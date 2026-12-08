import '@tanstack/react-start/server-only'
import type { DailyReviewItem, DailyReviewState, DailyReviewSummary } from '~/shared/daily-review/contract'
import type { Db } from '../db.ts'
import { resolvedById } from '../highlights/resolve.ts'
import { signedInRead } from '../signed-in.ts'
import { stillThere, type TodaysPicks, todaysPicks } from './store.ts'

/** Today's picks as the page shows them, in the picked order; a highlight deleted since it was picked drops out. */
async function itemsOf(db: Db, userId: number, picks: TodaysPicks): Promise<DailyReviewItem[]> {
  if (!picks.size) return []
  const done = new Set(picks.done)
  const resolved = await resolvedById(db, userId, picks.ids)
  return resolved.map(({ book, view }) => ({
    id: view.id,
    text: view.text,
    note: view.note,
    color: view.color,
    book,
    href: view.place?.href ?? null,
    label: view.place?.label ?? null,
    done: done.has(view.id),
  }))
}

/** The Daily review page for the signed-in reader: their day, how many a day they chose, and today's highlights. */
export const dailyReviewState = (request: Request, now = new Date()): Promise<DailyReviewState> =>
  signedInRead(request, 'daily review read', async ({ session: { userId }, db }) => {
    const picks = await todaysPicks(db, userId, now)
    return { state: 'ready', day: picks.day, size: picks.size, items: await itemsOf(db, userId, picks) }
  })

const HIDDEN = { state: 'hidden' } as const

/**
 * The library card's count: how many of today's highlights are left and how many there are, leaving out any deleted
 * since they were picked. Hidden signed out, when the review is off, when nothing was picked, or when it can't be read.
 */
export const dailyReviewSummary = (request: Request, now = new Date()): Promise<DailyReviewSummary> =>
  signedInRead(
    request,
    'daily review summary',
    async ({ session: { userId }, db }): Promise<DailyReviewSummary> => {
      const picks = await todaysPicks(db, userId, now)
      const ids = picks.size ? await stillThere(db, userId, picks.ids) : []
      if (!ids.length) return HIDDEN
      const done = new Set(picks.done)
      return { state: 'ready', left: ids.filter((id) => !done.has(id)).length, total: ids.length }
    },
    { signedOut: HIDDEN, unavailable: HIDDEN },
  )
