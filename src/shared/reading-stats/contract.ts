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
export const DAY_WINDOW = { before: 7, after: 1 } as const
export const MAX_DAY_SECONDS = 86_400
export const MAX_FINISHED_SHOWN = 100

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

export type ReadingStatsState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | {
      state: 'ready'
      today: Day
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
