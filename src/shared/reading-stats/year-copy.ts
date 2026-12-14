/** The year in review's address, and the English lines of the card the server draws. */

import type { YearReview } from './year-review.ts'

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

export const yearReviewHref = (year: number) => `/account/stats/year/${year}`

export const daysReadLine = (days: number) => `${count(days, 'day', 'days')} with reading`

export const runLine = (days: number) => `${count(days, 'day', 'days')} in a row`

export const booksFinishedLine = (books: number) => `${count(books, 'book', 'books')} finished`

export const highlightsLine = (highlights: number) => count(highlights, 'highlight', 'highlights')

/** The card's time: whole hours, or whole minutes under an hour. */
export function cardTimeLine(seconds: number): string {
  const hours = Math.floor(seconds / 3_600)
  return hours >= 1 ? count(hours, 'hour', 'hours') : count(Math.floor(seconds / 60), 'minute', 'minutes')
}

/** The card's short lines, each left out when its number is nought. */
export function yearNumberLines(review: YearReview): string[] {
  return [
    review.daysRead > 0 ? daysReadLine(review.daysRead) : null,
    review.longestRun > 0 ? runLine(review.longestRun) : null,
    review.finished.length > 0 ? booksFinishedLine(review.finished.length) : null,
    review.highlights > 0 ? highlightsLine(review.highlights) : null,
  ].filter((line) => line !== null)
}
