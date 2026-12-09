import '@tanstack/react-start/server-only'
import { MAX_QUEUE } from '../../shared/listen-queue/limits.ts'
import { type BookRef, bookOf, slugOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'

export interface QueueRow {
  ref: BookRef
  addedAt: Date
}

interface RawRow {
  book_slug: string | null
  user_book_id: string | null
  added_at: Date
}

const rowOf = (raw: RawRow): QueueRow => ({ ref: bookOf(raw), addedAt: raw.added_at })

/** The reader's queue, first to play first. */
export async function listQueue(db: Db, userId: number): Promise<QueueRow[]> {
  const rows = await db<RawRow[]>`
    select book_slug, user_book_id, added_at from listen_queue where user_id = ${userId} order by position`
  return rows.map(rowOf)
}

/** Each ref once, in the order first given. */
function distinct(refs: readonly BookRef[]): BookRef[] {
  const seen = new Set<string>()
  return refs.filter((ref) => {
    const slug = slugOf(ref)
    if (seen.has(slug)) return false
    seen.add(slug)
    return true
  })
}

/**
 * Runs one change to the reader's queue with their user row locked, so two changes at once can't interleave, and writes
 * the queue `next` answers back with positions from 0, so the order never has gaps. `next` answers null to leave
 * the queue as it was.
 */
function change<R>(
  pool: Pool,
  userId: number,
  next: (rows: QueueRow[]) => { rows: QueueRow[] | null; result: R },
): Promise<R> {
  return pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    const { rows, result } = next(await listQueue(tx, userId))
    if (rows === null) return result
    await tx`delete from listen_queue where user_id = ${userId}`
    if (rows.length > 0)
      await tx`
        insert into listen_queue ${tx(
          rows.map((row, position) => ({
            user_id: userId,
            book_slug: row.ref.slug,
            user_book_id: row.ref.userBookId,
            position,
            added_at: row.addedAt,
          })),
        )}`
    return result
  })
}

/**
 * Puts books at the end of the queue or next, in the order given, skipping any already queued. An add that would take
 * the queue past `MAX_QUEUE` adds none of its books and answers `'full'`.
 */
export function addToQueue(
  pool: Pool,
  userId: number,
  refs: readonly BookRef[],
  at: 'end' | 'next',
): Promise<'ok' | 'full'> {
  return change(pool, userId, (rows) => {
    const queued = new Set(rows.map((row) => slugOf(row.ref)))
    const added = distinct(refs)
      .filter((ref) => !queued.has(slugOf(ref)))
      .map((ref) => ({ ref, addedAt: new Date() }))
    if (added.length === 0) return { rows: null, result: 'ok' as const }
    if (rows.length + added.length > MAX_QUEUE) return { rows: null, result: 'full' as const }
    return { rows: at === 'next' ? [...added, ...rows] : [...rows, ...added], result: 'ok' as const }
  })
}

/** Takes one book off the queue; a book not in it leaves the queue as it was. */
export function removeFromQueue(pool: Pool, userId: number, ref: BookRef): Promise<void> {
  const slug = slugOf(ref)
  return change(pool, userId, (rows) => {
    const kept = rows.filter((row) => slugOf(row.ref) !== slug)
    return { rows: kept.length === rows.length ? null : kept, result: undefined }
  })
}

/**
 * Puts the queue in a new order: the books named, in the order named, then any it doesn't name in their places. Books
 * named that aren't queued are passed over.
 */
export function orderQueue(pool: Pool, userId: number, refs: readonly BookRef[]): Promise<void> {
  return change(pool, userId, (rows) => {
    const bySlug = new Map(rows.map((row) => [slugOf(row.ref), row]))
    const named = distinct(refs).flatMap((ref) => bySlug.get(slugOf(ref)) ?? [])
    const placed = new Set(named)
    return { rows: [...named, ...rows.filter((row) => !placed.has(row))], result: undefined }
  })
}

/** Empties the queue, with the user row locked like every change, so a change under way can't bring books back. */
export function clearQueue(pool: Pool, userId: number): Promise<void> {
  return change(pool, userId, (rows) => ({ rows: rows.length > 0 ? [] : null, result: undefined }))
}
