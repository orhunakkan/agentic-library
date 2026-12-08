import type { Day } from './days.ts'
import type { YearPace } from './year-goal.ts'

export const TICK_MS = 5_000
export const IDLE_MS = 180_000
export const MAX_READING_STEP_MS = 10_000
export const MAX_LISTENING_STEP_MS = 300_000
export const MAX_SESSION_SECONDS = 14_400
/** The most words of pages read through that one session holds, as reading_time's check allows. */
export const MAX_SESSION_WORDS = 1_000_000
export const MAX_SESSIONS_PER_DAY = 200
/** A pause longer than this, with nothing counted, starts a new session: long enough to make tea mid-chapter. */
export const SESSION_GAP_MS = 10 * 60_000
/**
 * The longest a session can span from its start to the time it was last counted: its local day, and the first
 * counting step, which may begin before that day's midnight.
 */
export const MAX_SESSION_SPAN_MS = 86_400_000 + MAX_LISTENING_STEP_MS
export const DAY_WINDOW = { before: 7, after: 1 } as const
export const MAX_DAY_SECONDS = 86_400
export const MAX_FINISHED_SHOWN = 100
/** The books with the most time this year that the Stats page lists. */
export const MAX_BOOK_TIMES_SHOWN = 20
/** The newest sessions the Stats page lists. */
export const MAX_SESSIONS_SHOWN = 20
/** The seconds of pages read through a session needs before its words per minute show. */
export const MIN_SESSION_WORD_SECONDS = 120
/** The calendar's weeks before this one: with this week's days, the last year. */
export const CALENDAR_WEEKS = 52
/** The days the account's reading speed covers, today among them. */
export const SPEED_DAYS = 90
/** The seconds of pages read through those days need before the speed shows: 10 minutes. */
export const MIN_SPEED_WORD_SECONDS = 600

export interface DayStats {
  day: Day
  readingSeconds: number
  listeningSeconds: number
  goalMinutes: number
  met: boolean
}

export interface TotalStats {
  reading: number
  listening: number
}

export interface FinishedBook {
  book: string
  title: string
  href: string
  /** The newest finish. */
  finishedAt: string
  /** How many times the reader finished the book: more than one after a re-read. */
  reads: number
}

/** A day of the year calendar: its reading and listening, that day's goal, and whether it was met. */
export interface CalendarDay {
  day: Day
  seconds: number
  goalMinutes: number
  met: boolean
}

/** A book's time this year, reading and listening, with how many sessions and the last day it was read. */
export interface BookTime {
  book: string
  title: string
  /** Null for a book no longer in the library. */
  href: string | null
  readingSeconds: number
  listeningSeconds: number
  sessions: number
  lastDay: Day
}

/** A stretch of reading or listening. */
export interface SessionStats {
  /** The session's id, as the browser chose it: two sessions can share a start once the server clamps it. */
  id: string
  /** Null for a session with no book: a repository file read aloud, or a private book since deleted. */
  book: string | null
  title: string | null
  href: string | null
  kind: 'reading' | 'listening'
  startedAt: string
  seconds: number
  /** The session's speed over the pages read through in it, once they took MIN_SESSION_WORD_SECONDS; else null. */
  wordsPerMinute: number | null
}

export type ReadingStatsState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | {
      state: 'ready'
      today: Day
      /** The reader's time zone, which the page shows times in, so the server and the browser render them alike. */
      zone: string
      goalMinutes: number
      todaySeconds: number
      current: number
      best: number
      todayMet: boolean
      toKeepSeconds: number
      week: DayStats[]
      totals: { week: TotalStats; month: TotalStats; year: TotalStats; all: TotalStats }
      finished: FinishedBook[]
      finishedThisYear: number
      hasAny: boolean
      /** The years the reader can review, newest first, always with the current year. */
      years: number[]
      /** This year's goals and how far along each is; null where the reader set none. */
      yearGoal: { year: number; books: YearPace | null; hours: YearPace | null }
      /** Every day from the Sunday CALENDAR_WEEKS weeks before this week's Sunday up to today. */
      calendar: CalendarDay[]
      /** This year's books with the most time, the most first. */
      books: BookTime[]
      /** The newest sessions, newest first. */
      sessions: SessionStats[]
      /**
       * From which day time is split by book, while this year holds time from before then; null once it doesn't.
       */
      unsplitBefore: Day | null
      /** Words a minute over the pages read through in the last SPEED_DAYS, or null until there are enough. */
      speed: { wordsPerMinute: number; days: typeof SPEED_DAYS } | null
    }

export type ReadingSummaryState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | {
      state: 'ready'
      todaySeconds: number
      goalMinutes: number
      current: number
      todayMet: boolean
      /** This year's reads against the books goal, or null when the reader set none. */
      yearBooks: YearPace | null
    }

/** The bounds of a yearly goal, as `reading_year_goals` checks them. A blank count means no goal. */
export const YEAR_GOAL_LIMITS = { books: { min: 1, max: 1000 }, hours: { min: 1, max: 5000 } } as const

/** A year's goal: books to finish and hours to read and listen, each null when the reader set none. */
export interface YearGoalCounts {
  books: number | null
  hours: number | null
}

export const GOAL_ERROR_CODES = ['invalid', 'signed_out', 'failed'] as const
export type GoalErrorCode = (typeof GOAL_ERROR_CODES)[number]

export const FINISHED_ERROR_CODES = ['invalid', 'signed_out', 'not_found', 'failed'] as const
export type FinishedErrorCode = (typeof FINISHED_ERROR_CODES)[number]
