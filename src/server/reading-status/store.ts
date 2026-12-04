import '@tanstack/react-start/server-only'
import { MAX_READS_PER_BOOK, type ReadingStatus } from '~/shared/reading-status/status'
import { onBook, onBookConflict, ownedBook, ownsBook } from '../books/book.ts'
import { type BookRef, bookOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { readingFor } from '../sync/store.ts'

/** A book's stored status row. `stopped` is where the reader gave up, set only for did not finish. */
export interface StoredStatus {
  status: ReadingStatus
  changedAt: Date
  stopped: { chapter: string | null; page: number } | null
}

export interface BookStatusRow {
  /** Null when the reader never chose a status for the book. */
  stored: StoredStatus | null
  reads: number
  /** The newest read's date, or null when there is none. */
  finishedAt: Date | null
}

interface RawStatus {
  status: ReadingStatus
  changed_at: Date
  stopped_chapter: string | null
  stopped_page: number | null
}

const toStored = (row: RawStatus): StoredStatus => ({
  status: row.status,
  changedAt: row.changed_at,
  stopped: row.stopped_page === null ? null : { chapter: row.stopped_chapter, page: row.stopped_page },
})

/** The book's status, how many times the reader finished it, and when last; empty for a book that isn't theirs. */
export async function getStatus(db: Db, userId: number, ref: BookRef): Promise<BookStatusRow> {
  const [[row], [reads]] = await Promise.all([
    db<RawStatus[]>`
      select status, changed_at, stopped_chapter, stopped_page from book_status
      where user_id = ${userId} and ${onBook(db, ref)} and ${ownedBook(db, userId, ref)}`,
    db<{ n: string; newest: Date | null }[]>`
      select count(*) as n, max(finished_at) as newest from book_reads
      where user_id = ${userId} and ${onBook(db, ref)} and ${ownedBook(db, userId, ref)}`,
  ])
  return { stored: row ? toStored(row) : null, reads: Number(reads?.n ?? 0), finishedAt: reads?.newest ?? null }
}

/** Takes the reader's lock, so two changes to their statuses can't interleave, and checks the book is theirs. */
async function lockedFor(tx: Db, userId: number, ref: BookRef): Promise<ReadingStatus | null | 'missing'> {
  await tx`select id from users where id = ${userId} for update`
  if (!(await ownsBook(tx, userId, ref))) return 'missing'
  const [row] = await tx<{ status: ReadingStatus }[]>`
    select status from book_status where user_id = ${userId} and ${onBook(tx, ref)}`
  return row?.status ?? null
}

async function addRead(tx: Db, userId: number, ref: BookRef): Promise<void> {
  await tx`
    insert into book_reads (user_id, book_slug, user_book_id)
    select ${userId}::bigint, ${ref.slug}::text, ${ref.userBookId}::uuid
    where (select count(*) from book_reads where user_id = ${userId} and ${onBook(tx, ref)}) < ${MAX_READS_PER_BOOK}`
}

/** Takes the book's newest read off. */
async function dropNewestRead(tx: Db, userId: number, ref: BookRef): Promise<void> {
  await tx`
    delete from book_reads where id = (
      select id from book_reads where user_id = ${userId} and ${onBook(tx, ref)}
      order by finished_at desc, id desc limit 1)`
}

/**
 * Takes off the read the book's current finish logged. That read is dated when the book became finished, in the same
 * transaction; a finish past the cap logged none, so every read is older and none is taken.
 */
async function dropFinishRead(tx: Db, userId: number, ref: BookRef): Promise<void> {
  await tx`
    delete from book_reads where id = (
      select id from book_reads
      where user_id = ${userId} and ${onBook(tx, ref)}
        and finished_at >= (select changed_at from book_status where user_id = ${userId} and ${onBook(tx, ref)})
      order by finished_at desc, id desc limit 1)`
}

async function writeStatus(tx: Db, userId: number, ref: BookRef, status: ReadingStatus): Promise<void> {
  const place = status === 'did_not_finish' ? await readingFor(tx, userId, ref) : null
  await tx`
    insert into book_status (user_id, book_slug, user_book_id, status, stopped_chapter, stopped_page)
    values (${userId}, ${ref.slug}, ${ref.userBookId}, ${status}, ${place?.chapter ?? null}, ${place?.page ?? null})
    on conflict ${onBookConflict(tx, ref)}
    do update set status = excluded.status, stopped_chapter = excluded.stopped_chapter,
      stopped_page = excluded.stopped_page, changed_at = now()`
}

async function changeStatus(
  tx: Db,
  userId: number,
  ref: BookRef,
  from: ReadingStatus | null,
  to: ReadingStatus | null,
) {
  if (from === 'finished' && to === 'finished') return
  if (to === 'finished') await addRead(tx, userId, ref)
  if (from === 'finished') await dropFinishRead(tx, userId, ref)
  if (to === null) await tx`delete from book_status where user_id = ${userId} and ${onBook(tx, ref)}`
  else await writeStatus(tx, userId, ref, to)
}

/**
 * Sets the book's status, or with null takes it off. Becoming finished logs a read, up to the cap; leaving finished
 * takes the newest read off, so a mistaken finish never counts. Did not finish copies the reader's place.
 */
export function setStatus(
  pool: Pool,
  userId: number,
  ref: BookRef,
  status: ReadingStatus | null,
): Promise<'ok' | 'missing'> {
  return pool.begin(async (tx) => {
    const from = await lockedFor(tx, userId, ref)
    if (from === 'missing') return 'missing'
    await changeStatus(tx, userId, ref, from, status)
    return 'ok'
  })
}

/**
 * "Not finished" on the Stats page: a finished book goes back to reading, its finish taken off; a book finished before
 * but not now keeps its status and loses its newest read, so the list it is on always loses it.
 */
export function unfinish(pool: Pool, userId: number, ref: BookRef): Promise<'ok' | 'missing'> {
  return pool.begin(async (tx) => {
    const from = await lockedFor(tx, userId, ref)
    if (from === 'missing') return 'missing'
    if (from === 'finished') await changeStatus(tx, userId, ref, from, 'reading')
    else await dropNewestRead(tx, userId, ref)
    return 'ok'
  })
}

/** Starts a finished book again: reading, with its reads kept, so the next finish counts as another. */
export function readAgain(pool: Pool, userId: number, ref: BookRef): Promise<'ok' | 'missing' | 'invalid'> {
  return pool.begin(async (tx) => {
    const from = await lockedFor(tx, userId, ref)
    if (from === 'missing') return 'missing'
    if (from !== 'finished') return 'invalid'
    await writeStatus(tx, userId, ref, 'reading')
    return 'ok'
  })
}

/** The automatic finish, at a book's end: finished with a read, or `'exists'` when it already is. */
export function finishBook(pool: Pool, userId: number, ref: BookRef): Promise<'added' | 'exists' | 'missing'> {
  return pool.begin(async (tx) => {
    const from = await lockedFor(tx, userId, ref)
    if (from === 'missing') return 'missing'
    if (from === 'finished') return 'exists'
    await changeStatus(tx, userId, ref, from, 'finished')
    return 'added'
  })
}

export interface FinishedRow {
  ref: BookRef
  /** The newest read's date, or when the book became finished if it has no read. */
  finishedAt: Date
  reads: number
}

/** One row per book that is finished or was ever finished, with its newest finish and number of reads, newest first. */
export async function listFinished(db: Db, userId: number): Promise<FinishedRow[]> {
  const rows = await db<{ book_slug: string | null; user_book_id: string | null; finished_at: Date; reads: string }[]>`
    select book_slug, user_book_id, count(id) as reads,
      coalesce(max(at) filter (where id is not null), max(at)) as finished_at
    from (
      select id, book_slug, user_book_id, finished_at as at from book_reads where user_id = ${userId}
      union all
      select null, book_slug, user_book_id, changed_at from book_status
      where user_id = ${userId} and status = 'finished'
    ) as finishes
    group by book_slug, user_book_id
    order by finished_at desc, book_slug, user_book_id`
  return rows.map((r) => ({ ref: bookOf(r), finishedAt: r.finished_at, reads: Number(r.reads) }))
}

export interface ReadRow {
  ref: BookRef
  finishedAt: Date
}

/** Every finished read, newest first: what counts finishes by year. */
export async function listReads(db: Db, userId: number): Promise<ReadRow[]> {
  const rows = await db<{ book_slug: string | null; user_book_id: string | null; finished_at: Date }[]>`
    select book_slug, user_book_id, finished_at from book_reads
    where user_id = ${userId} order by finished_at desc, id`
  return rows.map((r) => ({ ref: bookOf(r), finishedAt: r.finished_at }))
}

/** How many reads finished from `from` up to `to`: a year's, when those are its first instants in the reader's zone. */
export async function countReads(db: Db, userId: number, from: Date, to: Date): Promise<number> {
  const [row] = await db<{ n: string }[]>`
    select count(*) as n from book_reads where user_id = ${userId} and finished_at >= ${from} and finished_at < ${to}`
  return Number(row?.n ?? 0)
}
