import '@tanstack/react-start/server-only'
import {
  type BookStatusState,
  effectiveStatus,
  type ReadingStatus,
  type StatusView,
} from '~/shared/reading-status/status'
import { onBook } from '../books/book.ts'
import { type BookRef, bookOf, refFor, slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { signedInRead } from '../signed-in.ts'
import { newPlaceCache, placeForRead } from '../sync/places.ts'
import { getStatus } from './store.ts'

/** When the reader last read or listened to the book, by its reading and listening places; null when never. */
async function placeTime(db: Db, userId: number, ref: BookRef): Promise<number | null> {
  const [row] = await db<{ at: Date | null }[]>`
    select greatest(
      (select max(at) from reading_places where user_id = ${userId} and ${onBook(db, ref)}),
      (select max(at) from listening_places where user_id = ${userId} and ${onBook(db, ref)})
    ) as at`
  return row?.at ? row.at.getTime() : null
}

/** The book's status as its page shows it, with the page the reader stopped at resolved into a label and a link. */
export async function statusView(db: Db, userId: number, slug: string): Promise<StatusView> {
  const ref = refFor(slug)
  const [row, placeAt] = await Promise.all([getStatus(db, userId, ref), placeTime(db, userId, ref)])
  const { stored } = row
  const status = effectiveStatus(stored && { status: stored.status, changedAt: stored.changedAt.getTime() }, placeAt)
  const place =
    status === 'did_not_finish' && stored?.stopped
      ? await placeForRead(db, userId, slug, stored.stopped.chapter, stored.stopped.page, newPlaceCache())
      : null
  return {
    status,
    reads: row.reads,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    stopped: place && { label: place.label, href: place.href },
  }
}

export const statusState = (request: Request, slug: string): Promise<BookStatusState> =>
  signedInRead(
    request,
    'reading status read',
    async ({ session, db }) => ({ state: 'ready' as const, ...(await statusView(db, session.userId, slug)) }),
    { signedOut: { state: 'hidden' } },
  )

interface BookRow {
  book_slug: string | null
  user_book_id: string | null
}

/**
 * Every book the reader has a status for, by slug, as the library filters them: each stored status, and the newest
 * reading or listening place per book, put through `effectiveStatus`. Three queries, whatever the size of the library.
 */
export async function libraryStatuses(db: Db, userId: number): Promise<Record<string, ReadingStatus>> {
  const [stored, read, heard] = await Promise.all([
    db<(BookRow & { status: ReadingStatus; changed_at: Date })[]>`
      select book_slug, user_book_id, status, changed_at from book_status where user_id = ${userId}`,
    db<(BookRow & { at: Date })[]>`
      select book_slug, user_book_id, at from reading_places where user_id = ${userId}`,
    db<(BookRow & { at: Date })[]>`
      select book_slug, user_book_id, max(at) as at from listening_places
      where user_id = ${userId} group by book_slug, user_book_id`,
  ])
  const placeAt = new Map<string, number>()
  for (const row of [...read, ...heard]) {
    const slug = slugOf(bookOf(row))
    placeAt.set(slug, Math.max(placeAt.get(slug) ?? 0, row.at.getTime()))
  }
  const statuses: Record<string, ReadingStatus> = {}
  const storedBy = new Map(stored.map((row) => [slugOf(bookOf(row)), row]))
  for (const slug of new Set([...storedBy.keys(), ...placeAt.keys()])) {
    const row = storedBy.get(slug)
    const status = effectiveStatus(
      row ? { status: row.status, changedAt: row.changed_at.getTime() } : null,
      placeAt.get(slug) ?? null,
    )
    if (status !== null) statuses[slug] = status
  }
  return statuses
}
