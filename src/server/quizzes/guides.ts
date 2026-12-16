import '@tanstack/react-start/server-only'
import type { CitationLink } from '~/shared/ask/events'
import { parseCitations } from '~/shared/ask/thread'
import { fromStored, type PagePosition, toStored } from '~/shared/content/position'
import { cutAtWord } from '~/shared/lib/cut-at-word'
import { onBook, onBookConflict } from '../books/book.ts'
import type { BookRef } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'

/** The longest study guide kept, in characters, as the table allows. */
export const GUIDE_MAX = 20_000

/** A study guide: the answer as the panel shows it, and the reader's page it was written up to. */
export interface StudyGuide {
  position: PagePosition
  /** With a marker where each citation goes. */
  text: string
  citations: CitationLink[]
  /** When the results it was written from were read, so one saved while it was being written counts as newer. */
  writtenAt: Date
}

export type NewGuide = StudyGuide

/** Text the database can hold: no NUL, and no half of a character that was cut in two. */
const storable = (text: string) => text.replaceAll('\u0000', '').toWellFormed()

/**
 * Keeps a book's study guide in place of the last, under the reader's row lock. It answers `'missing'`, keeping
 * nothing, when the book has no quiz results any more: they were deleted, or the book was, while it was being written.
 */
export function saveGuide(pool: Pool, userId: number, book: BookRef, guide: NewGuide): Promise<'saved' | 'missing'> {
  const { chapter, page } = toStored(guide.position)
  const body = cutAtWord(storable(guide.text), GUIDE_MAX)
  const citations = guide.citations.map(({ pageHref, label, citedText }) => ({
    pageHref,
    label: storable(label),
    citedText: storable(citedText),
  }))
  return pool.begin(async (tx) => {
    await tx`select 1 from users where id = ${userId} for update`
    const rows = await tx`
      insert into study_guides (user_id, book_slug, user_book_id, chapter, page, body, citations, created_at)
      select ${userId}::bigint, ${book.slug}::text, ${book.userBookId}::uuid, ${chapter}::text, ${page}::int,
        ${body}::text, ${tx.json(citations as never)}::jsonb, ${guide.writtenAt}::timestamptz
      where exists (select 1 from quiz_results where user_id = ${userId} and ${onBook(tx, book)})
      on conflict ${onBookConflict(tx, book)}
      do update set chapter = excluded.chapter, page = excluded.page, body = excluded.body,
        citations = excluded.citations, created_at = excluded.created_at
      returning 1`
    return rows.length ? ('saved' as const) : ('missing' as const)
  })
}

/** The reader's study guide for a book, without its links when they no longer check out; null when there is none. */
export async function getGuide(db: Db, userId: number, book: BookRef): Promise<StudyGuide | null> {
  const [row] = await db<
    { chapter: string | null; page: number; body: string; citations: unknown; created_at: Date }[]
  >`
    select chapter, page, body, citations, created_at from study_guides
    where user_id = ${userId} and ${onBook(db, book)}`
  return row
    ? {
        position: fromStored(row.chapter, row.page),
        text: row.body,
        citations: parseCitations(row.citations) ?? [],
        writtenAt: row.created_at,
      }
    : null
}

/** Deletes the reader's study guide for a book; answers how many went, one or none. */
export async function deleteGuide(db: Db, userId: number, book: BookRef): Promise<number> {
  const result = await db`delete from study_guides where user_id = ${userId} and ${onBook(db, book)}`
  return result.count
}

/** The database's time now, for a guide's `writtenAt`: results are dated by the same clock. */
export async function databaseTime(db: Db): Promise<Date> {
  const [row] = await db<{ now: Date }[]>`select now() as now`
  return row?.now ?? new Date()
}
