import '@tanstack/react-start/server-only'
import { MAX_TAGS } from '../../shared/highlights/tags.ts'
import { labelRows } from '../books/book.ts'
import { bookOf, slugOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { scheduleReadwisePush } from '../readwise/schedule.ts'
import { nudgeWebhooks } from '../webhooks/schedule.ts'
import { queueEvent } from '../webhooks/store.ts'
import { highlightsById, isHighlightId, tagsInUse } from './store.ts'

/** The one door to highlights for suggesting tags, and adding those the reader accepts. */

export interface TaggableHighlight {
  id: string
  quote: string
  note: string | null
  tags: string[]
  /** The book's title and author; null when it is no longer in the library. */
  bookTitle: string | null
  bookAuthor: string | null
}

/** The reader's highlights among `ids`, in that order; one that isn't theirs, or is in a book not ready, is left out. */
export async function highlightsToTag(db: Db, userId: number, ids: readonly string[]): Promise<TaggableHighlight[]> {
  const labelled = await labelRows(db, userId, await highlightsById(db, userId, ids), (row) => row.book)
  const byId = new Map(
    labelled.map(({ row, label }) => [
      row.id,
      {
        id: row.id,
        quote: row.exact,
        note: row.note,
        tags: row.tags,
        bookTitle: label.removed ? null : label.title,
        bookAuthor: label.removed ? null : label.author,
      },
    ]),
  )
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** The reader's tags, most used first. */
export async function tagsForSuggesting(db: Db, userId: number): Promise<string[]> {
  return (await tagsInUse(db, userId)).map(({ tag }) => tag)
}

/** Those of `tags` that a highlight of the reader's has, however rarely. */
export async function tagsTaken(db: Db, userId: number, tags: readonly string[]): Promise<Set<string>> {
  const rows = await db<{ tag: string }[]>`
    select distinct tag from highlights, unnest(tags) as tag
    where user_id = ${userId} and tag = any(${[...tags]}::text[])`
  return new Set(rows.map((row) => row.tag))
}

/** The reader's highlights with no tag that the Organise page hasn't asked about, newest first. */
export async function untaggedHighlights(db: Db, userId: number): Promise<string[]> {
  const rows = await db<{ id: string }[]>`
    select h.id from highlights h
    where h.user_id = ${userId} and h.tags = '{}'
      and not exists (select 1 from organise_items i where i.highlight_id = h.id)
    order by h.created_at desc, h.id`
  return rows.map((row) => row.id)
}

/**
 * Adds a tag to those of the reader's highlights that don't have it, and tells webhooks and Readwise as a change made
 * by hand does. `full` counts those left alone because they have as many tags as a highlight can.
 */
export async function tagHighlights(
  db: Pool,
  userId: number,
  ids: readonly string[],
  tag: string,
): Promise<{ tagged: number; full: number }> {
  const result = await db.begin(async (tx): Promise<{ tagged: number; full: number }> => {
    /** Locked in one order, so two calls about the same highlights can't deadlock. */
    const rows = await tx<{ id: string; book_slug: string | null; user_book_id: string | null; count: number }[]>`
      select id, book_slug, user_book_id, cardinality(tags) as count from highlights
      where id = any(${ids.filter(isHighlightId)}::uuid[]) and user_id = ${userId} and not (${tag} = any(tags))
      order by id for update`
    const open = rows.filter((row) => row.count < MAX_TAGS)
    if (open.length > 0)
      await tx`
        update highlights set tags = tags || ${tag}::text, updated_at = now()
        where id = any(${open.map((row) => row.id)}::uuid[])`
    for (const [book, changed] of Map.groupBy(open, (row) => slugOf(bookOf(row))))
      await queueEvent(
        tx,
        userId,
        'highlight.updated',
        changed.map((row) => row.id),
        book,
      )
    return { tagged: open.length, full: rows.length - open.length }
  })
  if (result.tagged > 0) {
    scheduleReadwisePush(userId)
    nudgeWebhooks()
  }
  return result
}
