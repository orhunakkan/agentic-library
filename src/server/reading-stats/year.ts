import '@tanstack/react-start/server-only'
import { dayIn, dayStartIn } from '~/shared/reading-stats/days'
import type { YearReviewState } from '~/shared/reading-stats/year-review'
import { labelRows } from '../books/book.ts'
import type { Db } from '../db.ts'
import { listReads } from '../reading-status/store.ts'
import { signedInRead } from '../signed-in.ts'
import { zoneOf } from './read.ts'
import { dayTotals, reviewYears, yearHighlights } from './store.ts'
import { type ResolvedHighlights, type ResolvedRead, toYearReview } from './year-view.ts'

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

type Found = Extract<YearReviewState, { state: 'ready' } | { state: 'not_found' }>

/** The reader's review of one year, or not found for a year after the current one or before their first. */
export async function yearReviewFor(db: Db, userId: number, year: number): Promise<Found> {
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
}

export const yearReviewState = (request: Request, year: number): Promise<YearReviewState> =>
  signedInRead(request, 'year review read', ({ session: { userId }, db }) => yearReviewFor(db, userId, year))
