import '@tanstack/react-start/server-only'
import { type BookStatusState, effectiveStatus, type StatusView } from '~/shared/reading-status/status'
import { onBook } from '../books/book.ts'
import { type BookRef, refFor } from '../books/ref.ts'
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
