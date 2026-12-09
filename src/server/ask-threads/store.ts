import '@tanstack/react-start/server-only'
import { parseThreadValue, type Thread, threadTitle } from '~/shared/ask/thread'
import { isUuid } from '../../shared/uuid.ts'
import { onBook, ownsBook } from '../books/book.ts'
import type { BookRef } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'

/** The most conversations a reader keeps about one book; past it the least recently updated goes. */
export const THREADS_PER_BOOK = 50

/** The most conversations a reader keeps in all; past it the least recently updated goes. */
export const THREADS_PER_USER = 1_000

export interface ThreadSummaryRow {
  id: string
  title: string
  turnCount: number
  updatedAt: Date
}

export interface ThreadRow {
  id: string
  thread: Thread
  updatedAt: Date
}

/** The reader's conversations about a book, newest first. */
export async function listThreads(db: Db, userId: number, book: BookRef): Promise<ThreadSummaryRow[]> {
  const rows = await db<{ id: string; title: string; turn_count: number; updated_at: Date }[]>`
    select id, title, turn_count, updated_at from ask_threads
    where user_id = ${userId} and ${onBook(db, book)}
    order by updated_at desc, id`
  return rows.map((row) => ({ id: row.id, title: row.title, turnCount: row.turn_count, updatedAt: row.updated_at }))
}

/** A value with every NUL character taken out of its strings: jsonb can't hold one. */
function withoutNul(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('\u0000', '')
  if (Array.isArray(value)) return value.map(withoutNul)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withoutNul(inner)]))
  return value
}

/** One of the reader's conversations about a book, read back through the thread parser; null when there is none. */
export async function getThread(db: Db, userId: number, book: BookRef, id: string): Promise<ThreadRow | null> {
  if (!isUuid(id)) return null
  const [row] = await db<{ thread: unknown; updated_at: Date }[]>`
    select thread, updated_at from ask_threads where id = ${id} and user_id = ${userId} and ${onBook(db, book)}`
  const thread = row && parseThreadValue(row.thread)
  return row && thread ? { id, thread, updatedAt: row.updated_at } : null
}

/**
 * Saves a conversation under the id the browser chose, replacing what that id held, under the reader's row lock. It
 * answers `'off'` while the reader has keeping off, `'missing'` when the book isn't the reader's, and `'taken'` when
 * the id is another reader's or another book's. After a new conversation, the least recently updated past
 * THREADS_PER_BOOK in the book, then past THREADS_PER_USER in all, are deleted. The thread is saved as given: the
 * caller checks it has turns, at most 100.
 */
export function saveThread(
  pool: Pool,
  userId: number,
  book: BookRef,
  id: string,
  thread: Thread,
): Promise<{ updatedAt: Date } | 'off' | 'missing' | 'taken'> {
  return pool.begin(async (tx) => {
    const [reader] = await tx<{ keep_ask_history: boolean }[]>`
      select keep_ask_history from users where id = ${userId} for update`
    /** Checked under the lock that turning keeping off takes too, so no save can land after it. */
    if (!reader?.keep_ask_history) return 'off' as const
    if (!(await ownsBook(tx, userId, book))) return 'missing' as const
    const clean = withoutNul(thread) as Thread
    const title = threadTitle(clean)
    const json = tx.json(clean as never)
    const [held] = await tx<{ user_id: string; book_slug: string | null; user_book_id: string | null }[]>`
      select user_id, book_slug, user_book_id from ask_threads where id = ${id}`
    if (held) {
      if (Number(held.user_id) !== userId || held.book_slug !== book.slug || held.user_book_id !== book.userBookId)
        return 'taken' as const
      const [updated] = await tx<{ updated_at: Date }[]>`
        update ask_threads set title = ${title}, thread = ${json}, turn_count = ${thread.turns.length},
          updated_at = now()
        where id = ${id}
        returning updated_at`
      return { updatedAt: (updated as { updated_at: Date }).updated_at }
    }
    const [created] = await tx<{ updated_at: Date }[]>`
      insert into ask_threads (id, user_id, book_slug, user_book_id, title, thread, turn_count)
      values (${id}, ${userId}, ${book.slug}, ${book.userBookId}, ${title}, ${json}, ${thread.turns.length})
      on conflict (id) do nothing
      returning updated_at`
    /** Only another reader can have raced this one to the id: this reader's saves wait on the lock. */
    if (!created) return 'taken' as const
    await tx`
      delete from ask_threads where id in (
        select id from ask_threads where user_id = ${userId} and ${onBook(tx, book)}
        order by updated_at desc, id offset ${THREADS_PER_BOOK})`
    await tx`
      delete from ask_threads where id in (
        select id from ask_threads where user_id = ${userId}
        order by updated_at desc, id offset ${THREADS_PER_USER})`
    return { updatedAt: created.updated_at }
  })
}

/** Deletes one of the reader's conversations about a book, and answers how many it deleted: 0 or 1. */
export async function deleteThread(db: Db, userId: number, book: BookRef, id: string): Promise<number> {
  if (!isUuid(id)) return 0
  const result = await db`delete from ask_threads where id = ${id} and user_id = ${userId} and ${onBook(db, book)}`
  return result.count
}

/** Deletes every conversation the reader has about a book, and answers how many. */
export async function deleteBookThreads(db: Db, userId: number, book: BookRef): Promise<number> {
  const result = await db`delete from ask_threads where user_id = ${userId} and ${onBook(db, book)}`
  return result.count
}

/** Deletes every conversation the reader kept, and answers how many. */
export async function deleteAllThreads(db: Db, userId: number): Promise<number> {
  const result = await db`delete from ask_threads where user_id = ${userId}`
  return result.count
}

/** Whether the reader's Ask conversations are kept in their account: off until they turn it on. */
export async function getKeepAskHistory(db: Db, userId: number): Promise<boolean> {
  const [row] = await db<{ keep_ask_history: boolean }[]>`select keep_ask_history from users where id = ${userId}`
  return row?.keep_ask_history ?? false
}

/**
 * Turns keeping conversations on or off, and answers what it was before. It takes the reader's row lock, as a save
 * does, so a save waits for it and then sees the new setting.
 */
export async function setKeepAskHistory(db: Db, userId: number, on: boolean): Promise<boolean> {
  const [row] = await db<{ previous: boolean }[]>`
    update users u set keep_ask_history = ${on}
    from (select keep_ask_history as previous from users where id = ${userId} for update) old
    where u.id = ${userId}
    returning old.previous`
  return row?.previous ?? on
}
