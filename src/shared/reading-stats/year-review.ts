/** The years a review can be asked for, whatever the reader's data. */
export const FIRST_REVIEW_YEAR = 2000
export const LAST_REVIEW_YEAR = 2200

/** A day counts as a day read with at least this much reading or listening. */
export const MIN_READ_DAY_SECONDS = 60

export interface YearBook {
  book: string
  title: string
  author: string
  href: string | null
  finishedAt: string
  /** True when the reader had finished the book before, in any year. */
  reread: boolean
}

export interface YearReview {
  year: number
  /** False while the year is still running in the reader's time zone. */
  complete: boolean
  readingSeconds: number
  listeningSeconds: number
  daysRead: number
  longestRun: number
  busiestMonth: { month: number; seconds: number } | null
  finished: YearBook[]
  highlights: number
  mostHighlighted: { book: string; title: string; href: string | null; count: number } | null
}

export type YearReviewState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | { state: 'not_found' }
  | { state: 'ready'; review: YearReview; years: number[] }

export const isReviewYear = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= FIRST_REVIEW_YEAR && (value as number) <= LAST_REVIEW_YEAR

/** The year in a path, as four digits only, or null. */
export function yearParam(param: string): number | null {
  if (!/^\d{4}$/.test(param)) return null
  const year = Number(param)
  return isReviewYear(year) ? year : null
}
