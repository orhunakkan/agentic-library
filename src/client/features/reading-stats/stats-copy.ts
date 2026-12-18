import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatDate, formatNumber } from '~/shared/i18n/intl-format'
import { YEAR_GOAL_LIMITS, type YearGoalCounts } from '~/shared/reading-stats/contract'
import type { Day } from '~/shared/reading-stats/days'
import type { YearPace } from '~/shared/reading-stats/year-goal'
import type { FinishedProblem, GoalProblem } from './stats-client'

/**
 * The Reading stats page's and the year in review's words, in the page's language: each function takes the page's
 * i18n, as most say a duration, a day or a count inside a sentence.
 */

const minutesOf = (seconds: number) => Math.floor(seconds / 60)

/** A duration in whole minutes, and hours past 60, such as "1 h 5 min". */
export function durationText(i18n: I18n, seconds: number): string {
  const minutes = minutesOf(seconds)
  const hours = formatNumber(i18n.locale, Math.floor(minutes / 60))
  const rest = minutes % 60
  if (minutes < 60) return i18n._(msg`${rest} min`)
  return i18n._(rest === 0 ? msg`${hours} h` : msg`${hours} h ${rest} min`)
}

export function todayText(i18n: I18n, todaySeconds: number, goalMinutes: number, met: boolean): string {
  const minutes = minutesOf(todaySeconds)
  return i18n._(
    met
      ? msg`${plural(minutes, { one: '# minute today · goal met', other: '# minutes today · goal met' })}`
      : msg`${minutes} of ${goalMinutes} minutes today`,
  )
}

export function streakText(i18n: I18n, current: number, todayMet: boolean, toKeepSeconds: number): string {
  if (current === 0) return i18n._(msg`No streak yet. Meet your goal today to start one.`)
  const days = formatNumber(i18n.locale, current)
  /** The streak's count chooses the form of “day”, and the minutes left the form of “minute”. */
  if (todayMet) return i18n._(msg`${plural(current, { one: `${days}-day streak`, other: `${days}-day streak` })}`)
  const more = Math.ceil(toKeepSeconds / 60)
  return i18n._(
    msg`${plural(current, {
      one: plural(more, {
        one: `${days}-day streak. Read # more minute today to keep it.`,
        other: `${days}-day streak. Read # more minutes today to keep it.`,
      }),
      other: plural(more, {
        one: `${days}-day streak. Read # more minute today to keep it.`,
        other: `${days}-day streak. Read # more minutes today to keep it.`,
      }),
    })}`,
  )
}

export const bestText = (i18n: I18n, best: number): string | null =>
  best >= 1 ? i18n._(msg`${plural(best, { one: 'Best: # day', other: 'Best: # days' })}`) : null

/** Noon UTC on a day, which every zone writes as that day. */
const dateOf = (day: Day) => `${day}T12:00:00Z`

/** A day of the week, short, or Today. */
export const dayLabel = (i18n: I18n, day: Day, today: Day): string =>
  day === today ? i18n._(msg`Today`) : formatDate(i18n.locale, dateOf(day), { weekday: 'short', timeZone: 'UTC' })

/** "2 December": a day of the year, without the year. */
const dayOfMonth = (i18n: I18n, day: Day) =>
  formatDate(i18n.locale, dateOf(day), { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** A day of the week for screen readers, with its minutes and whether it met the goal. */
export function dayName(i18n: I18n, day: Day, seconds: number, met: boolean): string {
  const date = formatDate(i18n.locale, dateOf(day), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  if (seconds < 60 && !met) return i18n._(msg`${date}: no reading`)
  const minutes = minutesOf(seconds)
  return i18n._(
    met
      ? msg`${plural(minutes, { one: `${date}: # minute, goal met`, other: `${date}: # minutes, goal met` })}`
      : msg`${plural(minutes, { one: `${date}: # minute, goal not met`, other: `${date}: # minutes, goal not met` })}`,
  )
}

/** "4 sessions · last read 2 December": a book's sessions this year and the last day it was read. */
export function bookTimeText(i18n: I18n, sessions: number, lastDay: Day): string {
  const last = dayOfMonth(i18n, lastDay)
  return i18n._(
    msg`${plural(sessions, { one: `# session · last read ${last}`, other: `# sessions · last read ${last}` })}`,
  )
}

/** Under time by book, while this year holds time from before sessions named their book. */
export function unsplitText(i18n: I18n, day: Day): string {
  const date = formatDate(i18n.locale, dateOf(day), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return i18n._(msg`Time from before ${date} isn’t split by book.`)
}

export const BOOK_TIME_EMPTY = msg`No time on a book this year yet.`
export const SESSIONS_EMPTY = msg`Your sessions show here from the next time you read or listen.`

/** The account's reading speed, the last row of Totals. */
export function speedText(i18n: I18n, speed: { wordsPerMinute: number; days: number } | null): string {
  if (!speed) return i18n._(msg`Read a few pages to see your speed.`)
  const { days } = speed
  return i18n._(
    msg`${plural(speed.wordsPerMinute, {
      one: `About # word a minute, over the last ${days} days`,
      other: `About # words a minute, over the last ${days} days`,
    })}`,
  )
}

export const SESSION_KINDS = {
  reading: msg({ message: 'Reading', context: 'a kind of session: time spent reading' }),
  listening: msg({ message: 'Listening', context: 'a kind of session: time spent listening' }),
} as const

/** A session's book, or "A book" for one with none: a repository file, or a private book since deleted. */
export const sessionBookTitle = (i18n: I18n, title: string | null): string => title ?? i18n._(msg`A book`)

export const sessionSpeedText = (i18n: I18n, wordsPerMinute: number): string =>
  i18n._(msg`${plural(wordsPerMinute, { one: '# word a minute', other: '# words a minute' })}`)

export const TOTAL_LABELS = {
  week: msg`Last 7 days`,
  month: msg`This month`,
  year: msg`This year`,
  all: msg`All time`,
} as const

export function totalsText(i18n: I18n, total: { reading: number; listening: number }): string {
  const reading = durationText(i18n, total.reading)
  if (total.listening === 0) return i18n._(msg`Reading ${reading}`)
  const listening = durationText(i18n, total.listening)
  return i18n._(msg`Reading ${reading} · Listening ${listening}`)
}

export const finishedCountText = (i18n: I18n, count: number): string =>
  i18n._(
    count === 0
      ? msg`No books finished this year yet.`
      : msg`${plural(count, { one: '# book finished this year', other: '# books finished this year' })}`,
  )

export function finishedDateText(i18n: I18n, iso: string, now = new Date()): string {
  const date = new Date(iso)
  const sameYear = date.getFullYear() === now.getFullYear()
  const day = formatDate(i18n.locale, date, { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
  return i18n._(msg`Finished ${day}`)
}

/** How many times a book was read, for a book read more than once; null otherwise. */
export const finishedReadsText = (i18n: I18n, reads: number): string | null =>
  reads > 1 ? i18n._(msg`${plural(reads, { one: 'Read # time', other: 'Read # times' })}`) : null

export function goalChoiceText(i18n: I18n, minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const restText = i18n._(msg`${plural(rest, { one: '# minute', other: '# minutes' })}`)
  if (hours === 0) return restText
  const hoursText = i18n._(msg`${plural(hours, { one: '# hour', other: '# hours' })}`)
  return rest === 0 ? hoursText : i18n._(msg`${hoursText} ${restText}`)
}

export function goalSavedText(i18n: I18n, minutes: number): string {
  const goal = goalChoiceText(i18n, minutes)
  return i18n._(msg`Saved. Your goal is ${goal} a day from today.`)
}

export type YearGoalKind = 'books' | 'hours'

const countText = (i18n: I18n, n: number, kind: YearGoalKind) =>
  i18n._(
    kind === 'books'
      ? msg`${plural(n, { one: '# book', other: '# books' })}`
      : msg`${plural(n, { one: '# hour', other: '# hours' })}`,
  )

/** "7 of 24 books in 2026": the year's count against its goal. */
export function yearGoalText(i18n: I18n, pace: YearPace, kind: YearGoalKind, year: number): string {
  const done = formatNumber(i18n.locale, pace.done)
  return i18n._(
    kind === 'books'
      ? msg`${plural(pace.goal, { one: `${done} of # book in ${year}`, other: `${done} of # books in ${year}` })}`
      : msg`${plural(pace.goal, { one: `${done} of # hour in ${year}`, other: `${done} of # hours in ${year}` })}`,
  )
}

/** Where the count stands against the year's linear pace: on track, behind, ahead, or met. */
export function paceText(i18n: I18n, pace: YearPace, kind: YearGoalKind): string {
  if (pace.met) return i18n._(msg`Goal met`)
  if (pace.ahead === 0) return i18n._(msg`On track`)
  const count = countText(i18n, Math.abs(pace.ahead), kind)
  return i18n._(pace.ahead < 0 ? msg`${count} behind` : msg`${count} ahead`)
}

export function yearGoalSavedText(i18n: I18n, { year, books, hours }: YearGoalCounts & { year: number }): string {
  const set = [
    books === null ? null : countText(i18n, books, 'books'),
    hours === null ? null : countText(i18n, hours, 'hours'),
  ].filter((part) => part !== null)
  const [first = '', second = ''] = set
  if (set.length === 0) return i18n._(msg`Saved. You have no yearly goal for ${year}.`)
  return i18n._(
    set.length === 1
      ? msg`Saved. Your ${year} goal is ${first}.`
      : msg`Saved. Your ${year} goals are ${first} and ${second}.`,
  )
}

export const unfinishedText = (i18n: I18n, title: string): string => i18n._(msg`${title} is no longer marked finished.`)

export const GOAL_ERRORS: Record<GoalProblem, MessageDescriptor> = {
  invalid: msg`That goal isn’t one of the choices.`,
  signed_out: msg`Sign in again to change your goal.`,
  failed: msg`Couldn’t save your goal. Try again.`,
}

/** What the yearly goals' form says of a problem, the limits written as the page writes numbers. */
export function yearGoalErrorText(i18n: I18n, problem: GoalProblem): string {
  if (problem === 'signed_out') return i18n._(msg`Sign in again to change your goals.`)
  if (problem === 'failed') return i18n._(msg`Couldn’t save your goals. Try again.`)
  const books = formatNumber(i18n.locale, YEAR_GOAL_LIMITS.books.max)
  const hours = formatNumber(i18n.locale, YEAR_GOAL_LIMITS.hours.max)
  return i18n._(msg`Enter whole numbers: up to ${books} books and ${hours} hours.`)
}

export const FINISHED_ERRORS: Record<FinishedProblem, MessageDescriptor> = {
  not_found: msg`That book isn’t in your library any more.`,
  signed_out: msg`Sign in again to change that.`,
  invalid: msg`Couldn’t change that. Try again.`,
  failed: msg`Couldn’t change that. Try again.`,
}

export const STATS_EMPTY = msg`Your reading time shows here once you read or listen to a book while signed in.`
export const STATS_UNAVAILABLE = msg`Your stats can’t be loaded right now. Try again in a moment.`
export const STATS_INTRO = msg`Time you spend reading and listening while signed in, on every device, by your local day and by book.`

/** The toast for a book just finished, in the reader or the player. */
export const finishedToast = (title: string): MessageDescriptor => msg`Finished ${title}. It’s in your reading stats.`
