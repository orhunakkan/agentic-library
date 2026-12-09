import '@tanstack/react-start/server-only'
import type { EntrySource } from '~/shared/book-journal/contract'
import { MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { type Capped, insertCapped, onBook, onBookConflict, ownedBook } from '../books/book.ts'
import { type BookRef, bookOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'

export interface BookNoteRow {
  body: string
  updatedAt: Date
}

export interface EntryInput {
  /** `YYYY-MM-DD`, in the reader's own calendar. */
  day: string
  body: string
  source: EntrySource
  question: string | null
}

export interface EntryRow extends EntryInput {
  id: string
  book: BookRef
  createdAt: Date
  updatedAt: Date
}

/** A book with a journal: how many entries it has, whether it has a book note, and when either last changed. */
export interface JournalBook {
  book: BookRef
  entries: number
  hasNote: boolean
  updatedAt: Date
}

export async function getBookNote(db: Db, userId: number, book: BookRef): Promise<BookNoteRow | null> {
  const [row] = await db<{ body: string; updated_at: Date }[]>`
    select body, updated_at from book_notes
    where user_id = ${userId} and ${onBook(db, book)} and ${ownedBook(db, userId, book)}`
  return row ? { body: row.body, updatedAt: row.updated_at } : null
}

/** Saves the reader's note on a book, replacing the one there; `'missing'` when the book isn't theirs. */
export async function saveBookNote(
  db: Db,
  userId: number,
  book: BookRef,
  body: string,
): Promise<BookNoteRow | 'missing'> {
  const [row] = await db<{ body: string; updated_at: Date }[]>`
    insert into book_notes (user_id, book_slug, user_book_id, body)
    select ${userId}::bigint, ${book.slug}::text, ${book.userBookId}::uuid, ${body}::text
    where ${ownedBook(db, userId, book)}
    on conflict ${onBookConflict(db, book)}
    do update set body = excluded.body, updated_at = now()
    returning body, updated_at`
  return row ? { body: row.body, updatedAt: row.updated_at } : 'missing'
}

/** Deletes the reader's note on a book; false when there was none. */
export async function deleteBookNote(db: Db, userId: number, book: BookRef): Promise<boolean> {
  const result = await db`delete from book_notes where user_id = ${userId} and ${onBook(db, book)}`
  return result.count > 0
}

/** Adds an entry under the per-book and per-reader caps; `'missing'` when the book isn't the reader's. */
export async function addEntry(
  pool: Pool,
  userId: number,
  book: BookRef,
  entry: EntryInput,
): Promise<Capped<EntryRow>> {
  return insertCapped(pool, userId, book, {
    table: 'journal_entries',
    limits: { perBook: MAX_ENTRIES_PER_BOOK, perUser: MAX_ENTRIES_PER_USER },
    values: entry,
    returning: ['id', 'created_at', 'updated_at'],
    /** The day is the one given: read back from the `date` column it would need a cast `returning` can't make. */
    toRow: (raw) => ({ ...entry, id: raw.id, book, createdAt: raw.created_at, updatedAt: raw.updated_at }),
  })
}

interface EntryRaw {
  id: string
  book_slug: string | null
  user_book_id: string | null
  day: string
  body: string
  source: EntrySource
  question: string | null
  created_at: Date
  updated_at: Date
}

const toEntry = (raw: EntryRaw): EntryRow => ({
  id: raw.id,
  book: bookOf(raw),
  day: raw.day,
  body: raw.body,
  source: raw.source,
  question: raw.question,
  createdAt: raw.created_at,
  updatedAt: raw.updated_at,
})

const ENTRY_COLUMNS = (db: Db) =>
  db`id, book_slug, user_book_id, day::text as day, body, source, question, created_at, updated_at`

/** Changes the day or text of one of the reader's entries; null when they have no such entry. */
export async function updateEntry(
  db: Db,
  userId: number,
  id: string,
  change: { day?: string; body?: string },
): Promise<EntryRow | null> {
  const [row] = await db<EntryRaw[]>`
    update journal_entries set
      day = coalesce(${change.day ?? null}::date, day),
      body = coalesce(${change.body ?? null}::text, body),
      updated_at = now()
    where id = ${id} and user_id = ${userId}
    returning ${ENTRY_COLUMNS(db)}`
  return row ? toEntry(row) : null
}

/** Deletes one of the reader's entries; false when they have no such entry. */
export async function deleteEntry(db: Db, userId: number, id: string): Promise<boolean> {
  const result = await db`delete from journal_entries where id = ${id} and user_id = ${userId}`
  return result.count > 0
}

/** The reader's entries in a book, newest day first, then newest made first; at most `limit` when given. */
export async function listEntries(db: Db, userId: number, book: BookRef, limit?: number): Promise<EntryRow[]> {
  const rows = await db<EntryRaw[]>`
    select ${ENTRY_COLUMNS(db)} from journal_entries
    where user_id = ${userId} and ${onBook(db, book)}
    order by day desc, created_at desc, id desc
    ${limit === undefined ? db`` : db`limit ${limit}`}`
  return rows.map(toEntry)
}

/** How many entries the reader has in a book. */
export async function countEntries(db: Db, userId: number, book: BookRef): Promise<number> {
  const [row] = await db<{ n: string }[]>`
    select count(*) as n from journal_entries where user_id = ${userId} and ${onBook(db, book)}`
  return Number(row?.n ?? 0)
}

/** Each book the reader has a note or entries on, the most recently changed first. */
export async function journalBooks(db: Db, userId: number): Promise<JournalBook[]> {
  const rows = await db<
    { book_slug: string | null; user_book_id: string | null; entries: string; has_note: boolean; updated_at: Date }[]
  >`
    select book_slug, user_book_id, count(*) filter (where kind = 'entry') as entries,
      bool_or(kind = 'note') as has_note, max(updated_at) as updated_at
    from (
      select book_slug, user_book_id, 'entry' as kind, updated_at from journal_entries where user_id = ${userId}
      union all
      select book_slug, user_book_id, 'note' as kind, updated_at from book_notes where user_id = ${userId}
    ) rows
    group by book_slug, user_book_id
    order by max(updated_at) desc, book_slug, user_book_id`
  return rows.map((row) => ({
    book: bookOf(row),
    entries: Number(row.entries),
    hasNote: row.has_note,
    updatedAt: row.updated_at,
  }))
}
