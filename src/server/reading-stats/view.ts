import '@tanstack/react-start/server-only'
import {
  type BookTime,
  CALENDAR_WEEKS,
  type CalendarDay,
  type DayStats,
  type FinishedBook,
  MAX_BOOK_TIMES_SHOWN,
  MAX_DAY_SECONDS,
  MAX_FINISHED_SHOWN,
  MAX_SESSIONS_SHOWN,
  MIN_SESSION_WORD_SECONDS,
  MIN_SPEED_WORD_SECONDS,
  type ReadingStatsState,
  type ReadingSummaryState,
  type SessionStats,
  SPEED_DAYS,
  type TotalStats,
  type YearGoalCounts,
} from '~/shared/reading-stats/contract'
import { addDays, type Day, dayIn, daysBetween, weekdayOf } from '~/shared/reading-stats/days'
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

/** One kind of time on one book this year, labelled, as `bookTotals` adds it up. */
export interface BookTimeRow {
  book: string
  title: string
  href: string | null
  kind: 'reading' | 'listening'
  seconds: number
  sessions: number
  lastDay: Day
}

/** A session with a start, labelled, as `recentSessions` gives it. */
export interface SessionRow {
  id: string
  book: string | null
  title: string | null
  href: string | null
  kind: 'reading' | 'listening'
  startedAt: Date
  seconds: number
  words: number
  wordSeconds: number
}

/** Whether this year has time from before sessions named a book, and when the first session with a start began. */
export interface BookSplit {
  unsplitThisYear: boolean
  firstStartedAt: Date | null
}

/** The first day of the year time by book covers: this year's, in the reader's zone. */
export const booksFrom = (today: Day): Day => `${today.slice(0, 4)}-01-01`

/** The first day the reading speed covers: today and the days before it make SPEED_DAYS. */
export const speedFrom = (today: Day): Day => addDays(today, 1 - SPEED_DAYS)

/** The words of the pages read through since `speedFrom`, and the seconds they took. */
export interface SpeedSums {
  words: number
  wordSeconds: number
}

/** The rows the Stats page adds to the summary's: the finished books, every read, this year's goal, and its sessions. */
interface StatsRows extends Rows {
  finished: readonly ResolvedFinished[]
  /** When each read finished, re-reads included, as `listReads` gives them. */
  reads: readonly Date[]
  yearGoal: YearGoalCounts | null
  bookTimes: readonly BookTimeRow[]
  sessions: readonly SessionRow[]
  split: BookSplit
  speed: SpeedSums
}

/** Each book's reading and listening this year together, the most time first, then the latest read. */
function bookTimesOf(rows: readonly BookTimeRow[], today: Day): BookTime[] {
  const from = booksFrom(today)
  const books = new Map<string, BookTime>()
  for (const row of rows) {
    if (row.lastDay < from) continue
    const book = books.get(row.book) ?? {
      book: row.book,
      title: row.title,
      href: row.href,
      readingSeconds: 0,
      listeningSeconds: 0,
      sessions: 0,
      lastDay: row.lastDay,
    }
    if (row.kind === 'reading') book.readingSeconds += row.seconds
    else book.listeningSeconds += row.seconds
    book.sessions += row.sessions
    if (row.lastDay > book.lastDay) book.lastDay = row.lastDay
    books.set(row.book, book)
  }
  const total = (book: BookTime) => book.readingSeconds + book.listeningSeconds
  return [...books.values()]
    .sort((a, b) => total(b) - total(a) || b.lastDay.localeCompare(a.lastDay) || a.title.localeCompare(b.title))
    .slice(0, MAX_BOOK_TIMES_SHOWN)
}

const sessionOf = (row: SessionRow): SessionStats => ({
  id: row.id,
  book: row.book,
  title: row.title,
  href: row.href,
  kind: row.kind,
  startedAt: row.startedAt.toISOString(),
  seconds: row.seconds,
  wordsPerMinute: row.wordSeconds >= MIN_SESSION_WORD_SECONDS ? Math.round((row.words / row.wordSeconds) * 60) : null,
})

/** The last seven days up to today, with each day's reading, listening and goal status. */
function weekDays(days: ReadonlyMap<Day, TotalStats>, today: Day, history: readonly GoalChange[]): DayStats[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6)
    const dayTotal = days.get(day) ?? { reading: 0, listening: 0 }
    const goalMinutes = goalOn(day, history)
    return {
      day,
      readingSeconds: dayTotal.reading,
      listeningSeconds: dayTotal.listening,
      goalMinutes,
      met: dayTotal.reading + dayTotal.listening >= goalMinutes * 60,
    }
  })
}

/** Every day from the Sunday `CALENDAR_WEEKS` before this week's Sunday up to today. */
function calendarDays(days: ReadonlyMap<Day, TotalStats>, today: Day, history: readonly GoalChange[]): CalendarDay[] {
  const from = addDays(today, -weekdayOf(today) - CALENDAR_WEEKS * 7)
  return Array.from({ length: daysBetween(from, today) + 1 }, (_, i) => {
    const day = addDays(from, i)
    const dayTotal = days.get(day)
    const seconds = dayTotal ? dayTotal.reading + dayTotal.listening : 0
    const goalMinutes = goalOn(day, history)
    return { day, seconds, goalMinutes, met: seconds >= goalMinutes * 60 }
  })
}

const finishedOf = (entry: ResolvedFinished): FinishedBook => ({
  book: entry.book,
  title: entry.title,
  href: entry.href,
  finishedAt: entry.finishedAt.toISOString(),
  reads: entry.reads,
})

/** The day before which this year's time wasn't split by book, or null when every session this year has a start. */
function unsplitBeforeOf(split: BookSplit, zone: string, today: Day): Day | null {
  if (!split.unsplitThisYear) return null
  return split.firstStartedAt ? dayIn(split.firstStartedAt, zone) : today
}

export function toStatsState(rows: StatsRows): Omit<Extract<ReadingStatsState, { state: 'ready' }>, 'years'> {
  const { today, zone, history } = rows
  const summary = summaryOf(rows)
  const sum = (keep: (day: Day) => boolean): TotalStats => {
    const total = { reading: 0, listening: 0 }
    for (const [day, dayTotal] of summary.days) {
      if (!keep(day)) continue
      total.reading += dayTotal.reading
      total.listening += dayTotal.listening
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
    zone,
    goalMinutes: summary.goalMinutes,
    todaySeconds: summary.todaySeconds,
    current: summary.current,
    best: summary.best,
    todayMet: summary.todayMet,
    toKeepSeconds: summary.toKeepSeconds,
    week: weekDays(summary.days, today, history),
    calendar: calendarDays(summary.days, today, history),
    totals: {
      week: sum((day) => day >= weekStart),
      month: sum((day) => day.slice(0, 7) === today.slice(0, 7)),
      year: yearTotal,
      all: sum(() => true),
    },
    finished: rows.finished.slice(0, MAX_FINISHED_SHOWN).map(finishedOf),
    finishedThisYear: rows.finished.filter((entry) => inYear(entry.finishedAt)).length,
    hasAny: summary.days.size > 0 || rows.finished.length > 0,
    yearGoal: {
      year: Number(year),
      books: goal?.books ? paceOf(readsThisYear, goal.books, today) : null,
      hours: goal?.hours ? paceOf(hoursThisYear, goal.hours, today) : null,
    },
    books: bookTimesOf(rows.bookTimes, today),
    sessions: rows.sessions.slice(0, MAX_SESSIONS_SHOWN).map(sessionOf),
    speed:
      rows.speed.wordSeconds >= MIN_SPEED_WORD_SECONDS
        ? { wordsPerMinute: Math.round((rows.speed.words / rows.speed.wordSeconds) * 60), days: SPEED_DAYS }
        : null,
    unsplitBefore: unsplitBeforeOf(rows.split, zone, today),
  }
}
