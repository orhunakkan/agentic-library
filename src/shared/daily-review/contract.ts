import type { HighlightColor } from '../highlights/colors.ts'
import { isObject } from '../lib/json-shape.ts'

/** What the reader does with a highlight in the daily review: Keep, Less often, or Don't show again. */
export const REVIEW_ACTIONS = ['keep', 'less', 'retire'] as const

export type ReviewAction = (typeof REVIEW_ACTIONS)[number]

export function isReviewAction(value: unknown): value is ReviewAction {
  return REVIEW_ACTIONS.some((action) => action === value)
}

/** The Daily review page, where its plain forms post too. */
export const DAILY_REVIEW_PATH = '/account/review'

/** Where a review of one highlight is posted as JSON. */
export const reviewActionPath = (id: string) => `${DAILY_REVIEW_PATH}/${encodeURIComponent(id)}`

/** The JSON body of a review: `{ action }`, or null for anything else. */
export function parseReviewBody(value: unknown): { action: ReviewAction } | null {
  return isObject(value) && isReviewAction(value.action) ? { action: value.action } : null
}

export interface DailyReviewItem {
  id: string
  text: string
  note: string | null
  color: HighlightColor
  book: { slug: string; title: string; author: string }
  /** Where it is in the reader, or null when the passage can't be found. */
  href: string | null
  label: string | null
  done: boolean
}

export type DailyReviewState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | { state: 'ready'; day: string; size: number; items: DailyReviewItem[] }

/** The library card's count: how many of today's highlights are left, or hidden when there is nothing to show. */
export type DailyReviewSummary = { state: 'ready'; left: number; total: number } | { state: 'hidden' }
