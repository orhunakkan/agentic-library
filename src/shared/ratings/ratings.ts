import { isInt } from '../lib/json-shape.ts'

export const MIN_STARS = 0.5
export const MAX_STARS = 5

/** A rating: a half step from 0.5 to 5, as `isStars` checks. */
export type Stars = number

export const STAR_VALUES: readonly Stars[] = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]

export function isStars(value: unknown): value is Stars {
  return typeof value === 'number' && isInt(value * 2, MIN_STARS * 2, MAX_STARS * 2)
}

/** The stars a smart shelf's rule can ask for, which stay whole. */
export const WHOLE_STARS = [1, 2, 3, 4, 5] as const

export type WholeStars = (typeof WHOLE_STARS)[number]

export function isWholeStars(value: unknown): value is WholeStars {
  return WHOLE_STARS.some((stars) => stars === value)
}

export interface RatingBody {
  book: string
  stars: Stars | null
}

export type RatingErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'failed'

export type RatingState = { state: 'hidden' } | { state: 'unavailable' } | { state: 'ready'; stars: Stars | null }
