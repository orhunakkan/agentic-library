import { type ChangeResult, post, readChange } from '~/client/lib/post'
import { isObject } from '~/shared/lib/json-shape'
import {
  FINISHED_ERROR_CODES,
  type FinishedErrorCode,
  GOAL_ERROR_CODES,
  type GoalErrorCode,
  type YearGoalCounts,
} from '~/shared/reading-stats/contract'

export type GoalProblem = GoalErrorCode
export type FinishedProblem = FinishedErrorCode

export interface SavedGoal {
  minutes: number
  fromDay: string
}

export interface SavedYearGoal extends YearGoalCounts {
  year: number
}

export interface FinishedAnswer {
  book: string
  finished: boolean
  added: boolean
}

async function send<T, P extends string>(
  path: string,
  body: unknown,
  pick: (body: Record<string, unknown>) => T | undefined,
  codes: readonly P[],
): Promise<ChangeResult<T, P | 'failed'>> {
  try {
    return await readChange(await post(path, body), pick, codes)
  } catch {
    return { ok: false, problem: 'failed' }
  }
}

const goalOf = (body: Record<string, unknown>): SavedGoal | undefined => {
  const { goal } = body
  return isObject(goal) && typeof goal.minutes === 'number' && typeof goal.fromDay === 'string'
    ? { minutes: goal.minutes, fromDay: goal.fromDay }
    : undefined
}

const isCount = (value: unknown): value is number | null => value === null || typeof value === 'number'

const yearGoalOf = (body: Record<string, unknown>): SavedYearGoal | undefined => {
  const { goal } = body
  return isObject(goal) && typeof goal.year === 'number' && isCount(goal.books) && isCount(goal.hours)
    ? { year: goal.year, books: goal.books, hours: goal.hours }
    : undefined
}

const finishedOf = (body: Record<string, unknown>): FinishedAnswer | undefined =>
  typeof body.book === 'string' && typeof body.finished === 'boolean' && typeof body.added === 'boolean'
    ? { book: body.book, finished: body.finished, added: body.added }
    : undefined

export function saveGoal(minutes: number, zone: string): Promise<ChangeResult<SavedGoal, GoalProblem>> {
  return send('/account/stats/goal', { minutes, zone }, goalOf, GOAL_ERROR_CODES)
}

/** Sets this year's goal, the year being today's in the zone; both null clears it. */
export function saveYearGoal(
  books: number | null,
  hours: number | null,
  zone: string,
): Promise<ChangeResult<SavedYearGoal, GoalProblem>> {
  return send('/account/stats/year-goal', { books, hours, zone }, yearGoalOf, GOAL_ERROR_CODES)
}

export function setFinished(book: string, finished: boolean): Promise<ChangeResult<FinishedAnswer, FinishedProblem>> {
  return send('/account/stats/finished', { book, finished }, finishedOf, FINISHED_ERROR_CODES)
}
