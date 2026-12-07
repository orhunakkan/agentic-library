import '@tanstack/react-start/server-only'
import { MAX_SESSIONS_SHOWN, type ReadingStatsState, type ReadingSummaryState } from '~/shared/reading-stats/contract'
import { dayIn, dayStartIn, isTimeZone } from '~/shared/reading-stats/days'
import { labelRows, labelsFor } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { countReads, type FinishedRow, listFinished, listReads } from '../reading-status/store.ts'
import { signedInRead } from '../signed-in.ts'
import {
  type BookTotal,
  bookSplit,
  bookTotals,
  dayTotals,
  goalHistory,
  recentSessions,
  reviewYears,
  type StartedSession,
  speedSince,
  timeZoneOf,
  yearGoalOf,
} from './store.ts'
import {
  type BookTimeRow,
  booksFrom,
  type ResolvedFinished,
  type SessionRow,
  speedFrom,
  toStatsState,
  toSummaryState,
} from './view.ts'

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

async function labelBookTimes(db: Db, userId: number, rows: readonly BookTotal[]): Promise<BookTimeRow[]> {
  const labelled = await labelRows(db, userId, rows, (r) => r.ref)
  return labelled.map(({ row, slug: book, label }) => ({
    book,
    title: label.title,
    href: label.href,
    kind: row.kind,
    seconds: row.seconds,
    sessions: row.sessions,
    lastDay: row.lastDay,
  }))
}

/** Each session with its book's label; a session with no book, or a private book not ready, has no title or link. */
async function labelSessions(db: Db, userId: number, rows: readonly StartedSession[]): Promise<SessionRow[]> {
  const labels = await labelsFor(
    db,
    userId,
    rows.flatMap((r) => (r.ref ? [r.ref] : [])),
  )
  return rows.map(({ ref, ...session }) => {
    const book = ref && slugOf(ref)
    const label = book ? labels.get(book) : undefined
    return { ...session, book, title: label?.title ?? null, href: label?.href ?? null }
  })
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
    const [resolved, years, yearGoal, bookTimes, sessions, split, speed] = await Promise.all([
      resolveFinished(db, userId, finished),
      reviewYears(db, userId, zone, today),
      yearGoalOf(db, userId, Number(today.slice(0, 4))),
      bookTotals(db, userId, booksFrom(today)).then((rows) => labelBookTimes(db, userId, rows)),
      recentSessions(db, userId, MAX_SESSIONS_SHOWN).then((rows) => labelSessions(db, userId, rows)),
      bookSplit(db, userId, booksFrom(today)),
      speedSince(db, userId, speedFrom(today)),
    ])
    const state = toStatsState({
      today,
      zone,
      totals,
      history,
      finished: resolved,
      reads: reads.map((read) => read.finishedAt),
      yearGoal,
      bookTimes,
      sessions,
      split,
      speed,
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
