import { isBookSlug } from '../../shared/content/book-slug.ts'
import { exactly, isObject } from '../../shared/lib/json-shape.ts'
import { YEAR_GOAL_LIMITS, type YearGoalCounts } from '../../shared/reading-stats/contract.ts'
import { isTimeZone } from '../../shared/reading-stats/days.ts'
import { isGoalChoice } from '../../shared/reading-stats/goals.ts'

export interface GoalInput {
  minutes: number
  zone: string
}

export interface YearGoalInput extends YearGoalCounts {
  zone: string
}

export interface FinishedInput {
  book: string
  finished: boolean
}

export function parseGoal(value: unknown): GoalInput | null {
  if (!isObject(value) || !exactly(value, ['minutes', 'zone'])) return null
  const { minutes, zone } = value
  if (!isGoalChoice(minutes) || !isTimeZone(zone)) return null
  return { minutes, zone }
}

/** Null, or a whole number within the kind's bounds. */
function isYearCount(value: unknown, kind: keyof typeof YEAR_GOAL_LIMITS): value is number | null {
  if (value === null) return true
  const { min, max } = YEAR_GOAL_LIMITS[kind]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function parseYearGoal(value: unknown): YearGoalInput | null {
  if (!isObject(value) || !exactly(value, ['books', 'hours', 'zone'])) return null
  const { books, hours, zone } = value
  if (!isYearCount(books, 'books') || !isYearCount(hours, 'hours') || !isTimeZone(zone)) return null
  return { books, hours, zone }
}

export function parseFinished(value: unknown): FinishedInput | null {
  if (!isObject(value) || !exactly(value, ['book', 'finished'])) return null
  const { book, finished } = value
  if (!isBookSlug(book) || typeof finished !== 'boolean') return null
  return { book, finished }
}
