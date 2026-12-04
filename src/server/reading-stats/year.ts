import '@tanstack/react-start/server-only'
import { type Day, dayIn, dayStartIn } from '~/shared/reading-stats/days'
import { isReviewYear, type YearReviewState } from '~/shared/reading-stats/year-review'
import { labelRows } from '../books/book.ts'
import type { Db } from '../db.ts'
import { listReads } from '../reading-status/store.ts'
import { signedInRead } from '../signed-in.ts'
import { zoneOf } from './read.ts'
import { activeYears, dayTotals, yearHighlights } from './store.ts'
import { type ResolvedHighlights, type ResolvedRead, toYearReview } from './year-view.ts'

/**
 * The years a reader can review, newest first: every year with their data, and always the current one. A year after
 * today's is left out, as a session may be dated a day ahead.
 */
export async function reviewYears(db: Db, userId: number, zone: string, today: Day): Promise<number[]> {
  const current = Number(today.slice(0, 4))
  const years = new Set((await activeYears(db, userId, zone)).filter((y) => isReviewYear(y) && y <= current))
  years.add(current)
  return [...years].sort((a, b) => b - a)
}

async function readsFor(db: Db, userId: number): Promise<ResolvedRead[]> {
  const labelled = await labelRows(db, userId, await listReads(db, userId), (r) => r.ref)
  return labelled.map(({ row, slug, label }) => ({
    book: slug,
    title: label.title,
    author: label.author,
    href: label.href,
    finishedAt: row.finishedAt,
  }))
}

async function highlightsFor(db: Db, userId: number, year: number, zone: string): Promise<ResolvedHighlights[]> {
  const rows = await yearHighlights(
    db,
    userId,
    dayStartIn(`${year}-01-01`, zone),
    dayStartIn(`${year + 1}-01-01`, zone),
  )
  const labelled = await labelRows(db, userId, rows, (r) => r.ref)
  return labelled.map(({ row, slug, label }) => ({
    book: slug,
    title: label.title,
    href: label.href,
    count: row.count,
  }))
}

/** The reader's review of one year, or not found for a year after the current one or before their first. */
export const yearReviewState = (request: Request, year: number): Promise<YearReviewState> =>
  signedInRead(request, 'year review read', async ({ session: { userId }, db }) => {
    const zone = await zoneOf(db, userId)
    const today = dayIn(new Date(), zone)
    const years = await reviewYears(db, userId, zone, today)
    if (year > (years[0] ?? year) || year < (years.at(-1) ?? year)) return { state: 'not_found' }
    const [totals, finished, highlights] = await Promise.all([
      dayTotals(db, userId),
      readsFor(db, userId),
      highlightsFor(db, userId, year, zone),
    ])
    return { state: 'ready', review: toYearReview({ year, today, zone, totals, finished, highlights }), years }
  })
