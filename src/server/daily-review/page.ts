import '@tanstack/react-start/server-only'
import type { DailyReviewItem, DailyReviewState } from '~/shared/daily-review/contract'
import type { Db } from '../db.ts'
import { resolvedById } from '../highlights/resolve.ts'
import { signedInRead } from '../signed-in.ts'
import { type TodaysPicks, todaysPicks } from './store.ts'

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
