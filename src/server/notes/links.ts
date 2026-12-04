import '@tanstack/react-start/server-only'
import type { Anchor } from '~/shared/highlights/anchor'
import { isUuid } from '../../shared/uuid.ts'
import { onBook } from '../books/book.ts'
import { type BookRef, bookOf } from '../books/ref.ts'
import type { Db } from '../db.ts'

/** How a note is attached: to a page by its opening words, or to a highlight's passage, copied when the note was made. */
export type NoteLinkKind = 'page' | 'passage'

/** Where a note is attached in a book, anchored as a bookmark (`'page'`) or a highlight (`'passage'`) is. */
export interface NoteLinkRow extends Anchor {
  noteId: string
  kind: NoteLinkKind
  /** The highlight the note was made from; null for a page, and once that highlight is deleted. */
  highlightId: string | null
  book: BookRef
}

/** A link to store with a new note: everything but the note and the book, which the caller names. */
export type NewNoteLink = Omit<NoteLinkRow, 'noteId' | 'book'>

interface Raw {
  note_id: string
  book_slug: string | null
  user_book_id: string | null
  kind: NoteLinkKind
  highlight_id: string | null
  chapter: string | null
  page: number
  start_offset: number
  end_offset: number
  exact: string
  prefix: string
  suffix: string
}

const COLUMNS = [
  'note_id',
  'book_slug',
  'user_book_id',
  'kind',
  'highlight_id',
  'chapter',
  'page',
  'start_offset',
  'end_offset',
  'exact',
  'prefix',
  'suffix',
] as const

const toRow = (raw: Raw): NoteLinkRow => ({
  noteId: raw.note_id,
  kind: raw.kind,
  highlightId: raw.highlight_id,
  book: bookOf(raw),
  chapter: raw.chapter,
  page: raw.page,
  start: raw.start_offset,
  end: raw.end_offset,
  exact: raw.exact,
  prefix: raw.prefix,
  suffix: raw.suffix,
})

/**
 * Attaches a note the reader just made, inside the transaction that made it. A highlight has at most one note, so a
 * link to a highlight that has one already stores nothing and answers `'linked'`.
 */
export async function linkNote(
  tx: Db,
  userId: number,
  noteId: string,
  book: BookRef,
  row: NewNoteLink,
): Promise<'ok' | 'linked'> {
  const stored = await tx`
    insert into note_links (note_id, user_id, book_slug, user_book_id, kind, highlight_id, chapter, page, start_offset,
      end_offset, exact, prefix, suffix)
    values (${noteId}, ${userId}, ${book.slug}, ${book.userBookId}, ${row.kind}, ${row.highlightId}, ${row.chapter},
      ${row.page}, ${row.start}, ${row.end}, ${row.exact}, ${row.prefix}, ${row.suffix})
    on conflict (highlight_id) where highlight_id is not null do nothing`
  return stored.count === 1 ? 'ok' : 'linked'
}

/** The note attached to the reader's highlight, or null when it has none. */
export async function noteOfHighlight(db: Db, userId: number, highlightId: string): Promise<string | null> {
  const [row] = await db<{ note_id: string }[]>`
    select note_id from note_links where highlight_id = ${highlightId} and user_id = ${userId}`
  return row?.note_id ?? null
}

/** The reader's links in one book, oldest first; the caller puts them in reading order once it has the pages. */
export async function listLinksForBook(db: Db, userId: number, book: BookRef): Promise<NoteLinkRow[]> {
  const rows = await db<Raw[]>`
    select ${db(COLUMNS)} from note_links
    where user_id = ${userId} and ${onBook(db, book)}
    order by created_at, note_id`
  return rows.map(toRow)
}

/** Where the reader's note is attached, or null when it is not attached or not theirs. */
export async function getLink(db: Db, userId: number, noteId: string): Promise<NoteLinkRow | null> {
  if (!isUuid(noteId)) return null
  const [row] = await db<Raw[]>`
    select ${db(COLUMNS)} from note_links where note_id = ${noteId} and user_id = ${userId}`
  return row ? toRow(row) : null
}

/** Detaches the reader's note, keeping the note; false when it was not attached or not theirs. */
export async function unlinkNote(db: Db, userId: number, noteId: string): Promise<boolean> {
  if (!isUuid(noteId)) return false
  const result = await db`delete from note_links where note_id = ${noteId} and user_id = ${userId}`
  return result.count > 0
}

/** The book each of the reader's attached notes is attached to, by note. */
export async function linkedBooks(db: Db, userId: number): Promise<Map<string, BookRef>> {
  const rows = await db<Pick<Raw, 'note_id' | 'book_slug' | 'user_book_id'>[]>`
    select note_id, book_slug, user_book_id from note_links where user_id = ${userId}`
  return new Map(rows.map((row) => [row.note_id, bookOf(row)]))
}
