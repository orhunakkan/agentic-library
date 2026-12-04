/** The year in review's words, shared by its page and the card the server draws. */

import type { YearReview } from './year-review.ts'

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

export const yearReviewHref = (year: number) => `/account/stats/year/${year}`

export const yearTitle = (year: number, complete: boolean) =>
  complete ? `Your ${year} in reading` : `Your ${year} so far`

export const daysReadLine = (days: number) => `${count(days, 'day', 'days')} with reading`

export const runLine = (days: number) => `${count(days, 'day', 'days')} in a row`

export const busiestMonthLine = (month: number) => `Most in ${MONTH_NAMES[month - 1] ?? ''}`

export const booksFinishedLine = (books: number) => `${count(books, 'book', 'books')} finished`

export const highlightsLine = (highlights: number) => count(highlights, 'highlight', 'highlights')

/** The note after the books finished, when some of them were re-reads; null when none were. */
export const rereadsNote = (rereads: number): string | null =>
  rereads === 0 ? null : `(${count(rereads, 're-read', 're-reads')})`

/** The card's time: whole hours, or whole minutes under an hour. */
export function cardTimeLine(seconds: number): string {
  const hours = Math.floor(seconds / 3_600)
  return hours >= 1 ? count(hours, 'hour', 'hours') : count(Math.floor(seconds / 60), 'minute', 'minutes')
}

export const yearEmptyLine = (year: number, complete: boolean) =>
  complete
    ? `Nothing read in ${year}.`
    : `Nothing read in ${year} yet. Time you spend reading while signed in shows here.`

/** The card's short lines, each left out when its number is nought. */
export function yearNumberLines(review: YearReview): string[] {
  return [
    review.daysRead > 0 ? daysReadLine(review.daysRead) : null,
    review.longestRun > 0 ? runLine(review.longestRun) : null,
    review.finished.length > 0 ? booksFinishedLine(review.finished.length) : null,
    review.highlights > 0 ? highlightsLine(review.highlights) : null,
  ].filter((line) => line !== null)
}

/** The image's alt text: what the card says, with the most-highlighted book only when the card names books. */
export function yearImageAlt(review: YearReview, titles: boolean): string {
  const time = `${cardTimeLine(review.readingSeconds + review.listeningSeconds)} reading and listening`
  const numbers = `${yearTitle(review.year, review.complete)}: ${[time, ...yearNumberLines(review)].join(', ')}.`
  return titles && review.mostHighlighted ? `${numbers} Most highlighted: ${review.mostHighlighted.title}.` : numbers
}
