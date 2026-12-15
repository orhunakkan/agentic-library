import '@tanstack/react-start/server-only'
import { type HighlightColor, knownColor } from '~/shared/highlights/colors'
import { type HighlightFilter, isFiltering, matchesHighlight } from '~/shared/highlights/filter'
import { MAX_SEARCH_HITS } from '~/shared/highlights/limits'
import { type HighlightStyle, knownStyle } from '~/shared/highlights/styles'
import { countTags, type TagCount } from '~/shared/highlights/tags'
import { canUse } from '../api-keys.ts'
import { sessionForRequest } from '../auth.ts'
import { labelRows } from '../books/book.ts'
import { type Db, getDb } from '../db.ts'
import { catchUpReadwise } from '../readwise/schedule.ts'
import { type BookHighlights, highlightsFor } from './resolve.ts'
import { bookSummaries, listForSearch, tagsInUse } from './store.ts'

/** One highlight found by a search across books, with the book it is in. */
export interface HighlightHit {
  id: string
  color: HighlightColor
  style: HighlightStyle
  text: string
  note: string | null
  tags: string[]
  updatedAt: string
  book: { slug: string; title: string; author: string; removed: boolean }
}

export interface HighlightsSummary {
  slug: string
  title: string
  author: string
  removed: boolean
  highlights: number
  notes: number
  updatedAt: string
}

export type HighlightsPageState =
  | { kind: 'signed_out' }
  | { kind: 'not_found' }
  | ({
      kind: 'book'
      total: number
      /** The tags in this book, to filter by. */
      tags: TagCount[]
      /** The reader's tags in every book, most used first, to offer when tagging. */
      tagsInUse: string[]
    } & BookHighlights)
  | { kind: 'all'; books: HighlightsSummary[]; readwise: boolean; tags: TagCount[] }
  | { kind: 'search'; filter: HighlightFilter; hits: HighlightHit[]; more: boolean; tags: TagCount[] }

/**
 * The Highlights page for the signed-in reader: one book's highlights, narrowed by `filter`, with `total` counting
 * them all and `tags` the tags among them; with no book, the highlights in every book that match a filter, or with no
 * filter the books that have highlights, both with the reader's tags in use.
 */
export async function highlightsPageState(
  request: Request,
  book: string | undefined,
  filter: HighlightFilter,
): Promise<HighlightsPageState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  catchUpReadwise(session.userId)
  const db = getDb()
  if (book) {
    const found = await highlightsFor(db, session.userId, book)
    if (!found) return { kind: 'not_found' }
    const highlights = found.highlights.filter((highlight) => matchesHighlight(filter, highlight))
    const used = await tagsInUse(db, session.userId)
    return {
      kind: 'book',
      ...found,
      highlights,
      total: found.highlights.length,
      tags: countTags(found.highlights),
      tagsInUse: used.map((t) => t.tag),
    }
  }
  const tags = await tagsInUse(db, session.userId)
  if (isFiltering(filter)) {
    return { kind: 'search', filter, tags, ...(await searchEveryBook(db, session.userId, filter)) }
  }
  const labelled = await labelRows(db, session.userId, await bookSummaries(db, session.userId), (s) => s.book)
  const books = labelled.map(({ row, slug, label: { title, author, removed } }): HighlightsSummary => {
    const { highlights, notes, updatedAt } = row
    return { slug, title, author, removed, highlights, notes, updatedAt: updatedAt.toISOString() }
  })
  return { kind: 'all', books, readwise: await canUse(db, session.userId, 'readwise'), tags }
}

/**
 * The reader's highlights in every book that match `filter`, newest changed first, at most `MAX_SEARCH_HITS`. A
 * private book that is gone or not ready drops out with its rows, so the cap counts only highlights the page can show.
 */
async function searchEveryBook(
  db: Db,
  userId: number,
  filter: HighlightFilter,
): Promise<{ hits: HighlightHit[]; more: boolean }> {
  const rows = await listForSearch(db, userId, { color: filter.color, noted: filter.noted, tag: filter.tag })
  const matching = rows.filter((row) => matchesHighlight(filter, { ...row, text: row.exact }))
  const labelled = await labelRows(db, userId, matching, (row) => row.book)
  const hits = labelled.slice(0, MAX_SEARCH_HITS).map(
    ({ row, slug, label: { title, author, removed } }): HighlightHit => ({
      id: row.id,
      color: knownColor(row.color),
      style: knownStyle(row.style),
      text: row.exact,
      note: row.note,
      tags: row.tags,
      updatedAt: row.updatedAt.toISOString(),
      book: { slug, title, author, removed },
    }),
  )
  return { hits, more: labelled.length > MAX_SEARCH_HITS }
}
