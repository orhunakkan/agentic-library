import { YEAR_GOAL_LIMITS, type YearGoalCounts } from '~/shared/reading-stats/contract'
import { type Day, weekdayOf } from '~/shared/reading-stats/days'
import { MONTH_NAMES } from '~/shared/reading-stats/year-copy'
import type { YearPace } from '~/shared/reading-stats/year-goal'
import type { FinishedProblem, GoalProblem } from './stats-client'

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const minutesOf = (seconds: number) => Math.floor(seconds / 60)

export function formatDuration(seconds: number): string {
  const minutes = minutesOf(seconds)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours.toLocaleString('en-GB')} h` : `${hours.toLocaleString('en-GB')} h ${rest} min`
}

export function todayLine(todaySeconds: number, goalMinutes: number, met: boolean): string {
  const minutes = minutesOf(todaySeconds)
  return met ? `${plural(minutes, 'minute', 'minutes')} today · goal met` : `${minutes} of ${goalMinutes} minutes today`
}

export function streakLine(current: number, todayMet: boolean, toKeepSeconds: number): string {
  if (current === 0) return 'No streak yet. Meet your goal today to start one.'
  const streak = `${current.toLocaleString('en-GB')}-day streak`
  if (todayMet) return streak
  return `${streak}. Read ${plural(Math.ceil(toKeepSeconds / 60), 'more minute', 'more minutes')} today to keep it.`
}

export const bestLine = (best: number): string | null => (best >= 1 ? `Best: ${plural(best, 'day', 'days')}` : null)

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export const dayLabel = (day: Day, today: Day): string => (day === today ? 'Today' : (SHORT_DAYS[weekdayOf(day)] ?? ''))

/** "2 December": a day of the year, without the year. */
const dayOfMonth = (day: Day) => `${Number(day.slice(8, 10))} ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]}`

export function dayName(day: Day, seconds: number, met: boolean): string {
  const date = `${LONG_DAYS[weekdayOf(day)]} ${dayOfMonth(day)}`
  if (seconds < 60 && !met) return `${date}: no reading`
  return `${date}: ${plural(minutesOf(seconds), 'minute', 'minutes')}, ${met ? 'goal met' : 'goal not met'}`
}

/** "4 sessions · last read 2 December": a book's sessions this year and the last day it was read. */
export const bookTimeLine = (sessions: number, lastDay: Day): string =>
  `${plural(sessions, 'session', 'sessions')} · last read ${dayOfMonth(lastDay)}`

/** Under time by book, while this year holds time from before sessions named their book. */
export const unsplitLine = (day: Day): string =>
  `Time from before ${dayOfMonth(day)} ${Number(day.slice(0, 4))} isn’t split by book.`

export const BOOK_TIME_EMPTY = 'No time on a book this year yet.'
export const SESSIONS_EMPTY = 'Your sessions show here from the next time you read or listen.'

/** The account's reading speed, the last row of Totals. */
export const speedLine = (speed: { wordsPerMinute: number; days: number } | null): string =>
  speed
    ? `About ${plural(speed.wordsPerMinute, 'word', 'words')} a minute, over the last ${speed.days} days`
    : 'Read a few pages to see your speed.'

export const SESSION_KINDS = { reading: 'Reading', listening: 'Listening' } as const

/** A session's book, or "A book" for one with none: a repository file, or a private book since deleted. */
export const sessionBookTitle = (title: string | null): string => title ?? 'A book'

export const sessionSpeedLine = (wordsPerMinute: number): string =>
  `${plural(wordsPerMinute, 'word', 'words')} a minute`

export const TOTAL_LABELS = { week: 'Last 7 days', month: 'This month', year: 'This year', all: 'All time' } as const

export function totalsLine(total: { reading: number; listening: number }): string {
  const reading = `Reading ${formatDuration(total.reading)}`
  return total.listening > 0 ? `${reading} · Listening ${formatDuration(total.listening)}` : reading
}

export function finishedCountLine(count: number): string {
  return count === 0 ? 'No books finished this year yet.' : `${plural(count, 'book', 'books')} finished this year`
}

export function finishedDateLine(iso: string, now = new Date()): string {
  const date = new Date(iso)
  const sameYear = date.getFullYear() === now.getFullYear()
  return `Finished ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })}`
}

/** How many times a book was read, for a book read more than once; null otherwise. */
export const finishedReadsLine = (reads: number): string | null =>
  reads > 1 ? `Read ${reads.toLocaleString('en-GB')} times` : null

export function goalChoiceLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return plural(rest, 'minute', 'minutes')
  const h = plural(hours, 'hour', 'hours')
  return rest === 0 ? h : `${h} ${plural(rest, 'minute', 'minutes')}`
}

export const goalSavedLine = (minutes: number) => `Saved. Your goal is ${goalChoiceLabel(minutes)} a day from today.`

export type YearGoalKind = 'books' | 'hours'

const YEAR_UNITS: Record<YearGoalKind, [one: string, many: string]> = {
  books: ['book', 'books'],
  hours: ['hour', 'hours'],
}

const countOf = (n: number, kind: YearGoalKind) => plural(n, ...YEAR_UNITS[kind])

/** "7 of 24 books in 2026": the year's count against its goal. */
export const yearGoalLine = (pace: YearPace, kind: YearGoalKind, year: number): string =>
  `${pace.done.toLocaleString('en-GB')} of ${countOf(pace.goal, kind)} in ${year}`

/** Where the count stands against the year's linear pace: on track, behind, ahead, or met. */
export function paceLine(pace: YearPace, kind: YearGoalKind): string {
  if (pace.met) return 'Goal met'
  if (pace.ahead === 0) return 'On track'
  return pace.ahead < 0 ? `${countOf(-pace.ahead, kind)} behind` : `${countOf(pace.ahead, kind)} ahead`
}

export function yearGoalSavedLine({ year, books, hours }: YearGoalCounts & { year: number }): string {
  const parts = [books === null ? null : countOf(books, 'books'), hours === null ? null : countOf(hours, 'hours')]
  const set = parts.filter((part) => part !== null)
  if (set.length === 0) return `Saved. You have no yearly goal for ${year}.`
  return set.length === 1
    ? `Saved. Your ${year} goal is ${set[0]}.`
    : `Saved. Your ${year} goals are ${set.join(' and ')}.`
}

export const finishedToast = (title: string) => `Finished ${title}. It’s in your reading stats.`

export const unfinishedLine = (title: string) => `${title} is no longer marked finished.`

export const GOAL_ERRORS: Record<GoalProblem, string> = {
  invalid: 'That goal isn’t one of the choices.',
  signed_out: 'Sign in again to change your goal.',
  failed: 'Couldn’t save your goal. Try again.',
}

const BOOKS_MAX = YEAR_GOAL_LIMITS.books.max.toLocaleString('en-GB')
const HOURS_MAX = YEAR_GOAL_LIMITS.hours.max.toLocaleString('en-GB')

export const YEAR_GOAL_ERRORS: Record<GoalProblem, string> = {
  invalid: `Enter whole numbers: up to ${BOOKS_MAX} books and ${HOURS_MAX} hours.`,
  signed_out: 'Sign in again to change your goals.',
  failed: 'Couldn’t save your goals. Try again.',
}

export const FINISHED_ERRORS: Record<FinishedProblem, string> = {
  not_found: 'That book isn’t in your library any more.',
  signed_out: 'Sign in again to change that.',
  invalid: 'Couldn’t change that. Try again.',
  failed: 'Couldn’t change that. Try again.',
}

export const STATS_EMPTY = 'Your reading time shows here once you read or listen to a book while signed in.'
export const STATS_UNAVAILABLE = 'Your stats can’t be loaded right now. Try again in a moment.'
export const STATS_INTRO =
  'Time you spend reading and listening while signed in, on every device, by your local day and by book.'

export function cardTodayLine(todaySeconds: number, goalMinutes: number, met: boolean): string {
  const minutes = minutesOf(todaySeconds)
  return met ? `Today: ${minutes} min · goal met` : `Today: ${minutes} of ${goalMinutes} min`
}

/** "7 of 24 books this year": the books goal's progress on the library card. */
export const cardYearLine = (pace: YearPace): string =>
  `${pace.done.toLocaleString('en-GB')} of ${plural(pace.goal, 'book', 'books')} this year`

export const cardStreakLine = (current: number): string | null =>
  current >= 1 ? `${current.toLocaleString('en-GB')}-day streak` : null
