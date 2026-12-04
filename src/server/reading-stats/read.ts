import '@tanstack/react-start/server-only'
import type { ReadingStatsState, ReadingSummaryState } from '~/shared/reading-stats/contract'
import { dayIn, dayStartIn, isTimeZone } from '~/shared/reading-stats/days'
import { labelRows } from '../books/book.ts'
import type { Db } from '../db.ts'
import { countReads, type FinishedRow, listFinished, listReads } from '../reading-status/store.ts'
import { signedInRead } from '../signed-in.ts'
import { dayTotals, goalHistory, reviewYears, timeZoneOf, yearGoalOf } from './store.ts'
import { type ResolvedFinished, toStatsState, toSummaryState } from './view.ts'

/** The reader's time zone, or UTC when none is known. */
export async function zoneOf(db: Db, userId: number): Promise<string> {
  const zone = await timeZoneOf(db, userId)
  return zone && isTimeZone(zone) ? zone : 'UTC'
}

async function resolveFinished(db: Db, userId: number, rows: readonly FinishedRow[]): Promise<ResolvedFinished[]> {
  const labelled = await labelRows(db, userId, rows, (r) => r.ref)
  return labelled.flatMap(({ row, slug: book, label }) =>
    label.href ? [{ book, title: label.title, href: label.href, finishedAt: row.finishedAt, reads: row.reads }] : [],
  )
}

export const statsState = (request: Request): Promise<ReadingStatsState> =>
  signedInRead(request, 'reading stats read', async ({ session: { userId }, db }) => {
    const [totals, history, zone, finished, reads] = await Promise.all([
      dayTotals(db, userId),
      goalHistory(db, userId),
      zoneOf(db, userId),
      listFinished(db, userId),
      listReads(db, userId),
    ])
    const today = dayIn(new Date(), zone)
    const [resolved, years, yearGoal] = await Promise.all([
      resolveFinished(db, userId, finished),
      reviewYears(db, userId, zone, today),
      yearGoalOf(db, userId, Number(today.slice(0, 4))),
    ])
    const state = toStatsState({
      today,
      zone,
      totals,
      history,
      finished: resolved,
      reads: reads.map((read) => read.finishedAt),
      yearGoal,
    })
    return { ...state, years }
  })

export const summaryState = (request: Request): Promise<ReadingSummaryState> =>
  signedInRead(request, 'reading stats read', async ({ session: { userId }, db }) => {
    const [totals, history, zone] = await Promise.all([
      dayTotals(db, userId),
      goalHistory(db, userId),
      zoneOf(db, userId),
    ])
    const today = dayIn(new Date(), zone)
    const year = Number(today.slice(0, 4))
    const [readsThisYear, yearGoal] = await Promise.all([
      countReads(db, userId, dayStartIn(`${year}-01-01`, zone), dayStartIn(`${year + 1}-01-01`, zone)),
      yearGoalOf(db, userId, year),
    ])
    return toSummaryState({ today, zone, totals, history, readsThisYear, yearGoal })
  })
