import '@tanstack/react-start/server-only'
import {
  type DayStats,
  type FinishedBook,
  MAX_DAY_SECONDS,
  MAX_FINISHED_SHOWN,
  type ReadingStatsState,
  type ReadingSummaryState,
  type TotalStats,
  type YearGoalCounts,
} from '~/shared/reading-stats/contract'
import { addDays, type Day, dayIn } from '~/shared/reading-stats/days'
import { type GoalChange, goalOn } from '~/shared/reading-stats/goals'
import { streaks } from '~/shared/reading-stats/streak'
import { paceOf } from '~/shared/reading-stats/year-goal'
import type { DayTotal } from './store.ts'

export interface ResolvedFinished extends Omit<FinishedBook, 'finishedAt'> {
  finishedAt: Date
}

interface Rows {
  today: Day
  zone: string
  totals: readonly DayTotal[]
  history: readonly GoalChange[]
}

/** Each day's reading and listening up to today, together at most 24 hours, reading first. */
export function perDay(totals: readonly DayTotal[], today: Day): Map<Day, TotalStats> {
  const days = new Map<Day, TotalStats>()
  for (const row of totals) {
    if (row.day > today) continue
    const day = days.get(row.day) ?? { reading: 0, listening: 0 }
    day[row.kind] += row.seconds
    days.set(row.day, day)
  }
  for (const day of days.values()) {
    day.reading = Math.min(day.reading, MAX_DAY_SECONDS)
    day.listening = Math.min(day.listening, MAX_DAY_SECONDS - day.reading)
  }
  return days
}

function summaryOf({ today, totals, history }: Rows) {
  const days = perDay(totals, today)
  const sums = new Map([...days].map(([day, t]) => [day, t.reading + t.listening]))
  return {
    days,
    todaySeconds: sums.get(today) ?? 0,
    goalMinutes: goalOn(today, history),
    ...streaks(sums, history, today),
  }
}

/** The rows the library card adds to the summary's: how many reads finished this year, and this year's goal. */
interface SummaryRows extends Rows {
  readsThisYear: number
  yearGoal: YearGoalCounts | null
}

export function toSummaryState(rows: SummaryRows): Extract<ReadingSummaryState, { state: 'ready' }> {
  const summary = summaryOf(rows)
  const books = rows.yearGoal?.books
  return {
    state: 'ready',
    todaySeconds: summary.todaySeconds,
    goalMinutes: summary.goalMinutes,
    current: summary.current,
    todayMet: summary.todayMet,
    yearBooks: books ? paceOf(rows.readsThisYear, books, rows.today) : null,
  }
}

const HOUR_SECONDS = 3_600

/** The rows the Stats page adds to the summary's: the finished books, every read, and this year's goal. */
interface StatsRows extends Rows {
  finished: readonly ResolvedFinished[]
  /** When each read finished, re-reads included, as `listReads` gives them. */
  reads: readonly Date[]
  yearGoal: YearGoalCounts | null
}

export function toStatsState(rows: StatsRows): Omit<Extract<ReadingStatsState, { state: 'ready' }>, 'years'> {
  const { today, zone, history } = rows
  const summary = summaryOf(rows)
  const week: DayStats[] = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6)
    const dayTotal = summary.days.get(day) ?? { reading: 0, listening: 0 }
    const goalMinutes = goalOn(day, history)
    return {
      day,
      readingSeconds: dayTotal.reading,
      listeningSeconds: dayTotal.listening,
      goalMinutes,
      met: dayTotal.reading + dayTotal.listening >= goalMinutes * 60,
    }
  })
  const sum = (keep: (day: Day) => boolean): TotalStats => {
    const total = { reading: 0, listening: 0 }
    for (const [day, t] of summary.days) {
      if (!keep(day)) continue
      total.reading += t.reading
      total.listening += t.listening
    }
    return total
  }
  const weekStart = addDays(today, -6)
  const year = today.slice(0, 4)
  const yearTotal = sum((day) => day.slice(0, 4) === year)
  const inYear = (at: Date) => dayIn(at, zone).slice(0, 4) === year
  /** Every read this year counts toward the books goal, so a re-read counts again, unlike `finishedThisYear`. */
  const readsThisYear = rows.reads.filter(inYear).length
  const hoursThisYear = Math.floor((yearTotal.reading + yearTotal.listening) / HOUR_SECONDS)
  const goal = rows.yearGoal
  return {
    state: 'ready',
    today,
    goalMinutes: summary.goalMinutes,
    todaySeconds: summary.todaySeconds,
    current: summary.current,
    best: summary.best,
    todayMet: summary.todayMet,
    toKeepSeconds: summary.toKeepSeconds,
    week,
    totals: {
      week: sum((day) => day >= weekStart),
      month: sum((day) => day.slice(0, 7) === today.slice(0, 7)),
      year: yearTotal,
      all: sum(() => true),
    },
    finished: rows.finished.slice(0, MAX_FINISHED_SHOWN).map((f) => ({
      book: f.book,
      title: f.title,
      href: f.href,
      finishedAt: f.finishedAt.toISOString(),
      reads: f.reads,
    })),
    finishedThisYear: rows.finished.filter((f) => inYear(f.finishedAt)).length,
    hasAny: summary.days.size > 0 || rows.finished.length > 0,
    yearGoal: {
      year: Number(year),
      books: goal?.books ? paceOf(readsThisYear, goal.books, today) : null,
      hours: goal?.hours ? paceOf(hoursThisYear, goal.hours, today) : null,
    },
  }
}
