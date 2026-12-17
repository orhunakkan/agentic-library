import '@tanstack/react-start/server-only'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { normaliseTag } from '../../shared/highlights/tags.ts'
import { MAX_FRESH, NAMES_PER_ITEM, type OrganiseKind } from '../../shared/organise/contract.ts'
import { isSmartShelf } from '../../shared/shelves/contract.ts'
import { cleanShelfName, MAX_SHELVES_PER_USER, shelfNameKey } from '../../shared/shelves/shelves.ts'
import { slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { allTags, tagsForSuggesting } from '../highlights/tagging.ts'
import { listShelves } from '../shelves/store.ts'
import { pickShelves, type ShelfChoice } from '../shelves/suggest.ts'

/**
 * The tags a model named, as they are kept: each as the app stores a tag, once, at most `max.all`, with at most
 * `max.fresh` that aren't in `known`. What can't be a tag is dropped.
 */
export function pickTags(
  names: readonly unknown[],
  known: readonly string[],
  max: { all: number; fresh: number },
): string[] {
  const picked = new Set<string>()
  let fresh = 0
  for (const name of names) {
    const tag = typeof name === 'string' ? normaliseTag(name) : null
    if (tag === null || picked.has(tag)) continue
    if (!known.includes(tag) && ++fresh > max.fresh) continue
    picked.add(tag)
  }
  return [...picked].slice(0, max.all)
}

/** The names a batch may use, and how the model's answer for each of its items is cleaned. */
export interface Names {
  /** The reader's manual shelves, or the tags they use most, then the new names suggested already. */
  sent: string[]
  /**
   * The names kept for one item, less those it has: the book's id for shelves, or the tags a highlight has. A new name
   * counts as known from then on, until there are as many new ones as may be.
   */
  pick(names: readonly unknown[], has: { bookId: string } | { tags: readonly string[] }): string[]
}

/** The names in the reader's open suggestions for one kind of item. */
async function openNames(db: Db, userId: number, kind: OrganiseKind): Promise<string[]> {
  const rows = await db<{ name: string }[]>`
    select distinct name from organise_items, unnest(names) as name
    where user_id = ${userId} and state = 'proposed'
      and ${kind === 'book' ? db`user_book_id is not null` : db`highlight_id is not null`}
    order by name`
  return rows.map((row) => row.name)
}

const oneFresh = (left: number) => ({ ...NAMES_PER_ITEM, fresh: Math.max(0, Math.min(NAMES_PER_ITEM.fresh, left)) })

async function shelfNames(db: Db, userId: number): Promise<Names> {
  const [shelves, open] = await Promise.all([listShelves(db, userId), openNames(db, userId, 'book')])
  const known: ShelfChoice[] = shelves.map((shelf) => ({ name: shelf.name, smart: isSmartShelf(shelf) }))
  const keys = new Set(known.map((shelf) => shelfNameKey(shelf.name)))
  const add = (name: string) => {
    if (keys.has(shelfNameKey(name))) return
    keys.add(shelfNameKey(name))
    known.push({ name, smart: false })
  }
  for (const name of open) add(name)
  /** Every name in `known` past the reader's own shelves is a new one. */
  const most = Math.min(MAX_FRESH.book, MAX_SHELVES_PER_USER - shelves.length)
  return {
    sent: known.filter((shelf) => !shelf.smart).map((shelf) => shelf.name),
    pick(names, has) {
      const slug = 'bookId' in has ? privateBookSlug(has.bookId) : ''
      const holding = shelves.filter((shelf) => shelf.books.map(slugOf).includes(slug))
      const on = new Set(holding.map((shelf) => shelfNameKey(shelf.name)))
      const others = names.flatMap((name) => {
        const cleaned = typeof name === 'string' ? cleanShelfName(name) : null
        return cleaned === null || on.has(shelfNameKey(cleaned)) ? [] : [cleaned]
      })
      const picked = pickShelves(others, known, oneFresh(most - (known.length - shelves.length)))
      for (const name of picked) add(name)
      return picked
    },
  }
}

async function tagNames(db: Db, userId: number): Promise<Names> {
  const [most, own, open] = await Promise.all([
    tagsForSuggesting(db, userId),
    allTags(db, userId),
    openNames(db, userId, 'highlight'),
  ])
  /** Every tag in `known` past the reader's own is a new one; a tag of theirs too rare to be sent isn't. */
  const known = [...new Set([...own, ...open])]
  return {
    sent: [...new Set([...most, ...open])],
    pick(names, has) {
      const left = MAX_FRESH.highlight - (known.length - own.length)
      const picked = pickTags(names, known, oneFresh(left)).filter((tag) => !('tags' in has && has.tags.includes(tag)))
      for (const tag of picked) if (!known.includes(tag)) known.push(tag)
      return picked
    },
  }
}

/** The shelves or tags a batch may use, as they are now. */
export const namesFor = (db: Db, userId: number, kind: OrganiseKind): Promise<Names> =>
  kind === 'book' ? shelfNames(db, userId) : tagNames(db, userId)
