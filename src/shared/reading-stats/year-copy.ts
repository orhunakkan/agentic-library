import type { I18n } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { YearReview } from './year-review.ts'

/** The year in review's address, and the lines of the card the server draws, in the reader's language. */

export const yearReviewHref = (year: number) => `/account/stats/year/${year}`

export const daysReadLine = (i18n: I18n, days: number) =>
  i18n._(msg`${plural(days, { one: '# day with reading', other: '# days with reading' })}`)

export const runLine = (i18n: I18n, days: number) =>
  i18n._(msg`${plural(days, { one: '# day in a row', other: '# days in a row' })}`)

export const booksFinishedLine = (i18n: I18n, books: number) =>
  i18n._(msg`${plural(books, { one: '# book finished', other: '# books finished' })}`)

export const highlightsLine = (i18n: I18n, highlights: number) =>
  i18n._(msg`${plural(highlights, { one: '# highlight', other: '# highlights' })}`)

/** The card's time: whole hours, or whole minutes under an hour. */
export function cardTimeLine(i18n: I18n, seconds: number): string {
  const hours = Math.floor(seconds / 3_600)
  if (hours >= 1) return i18n._(msg`${plural(hours, { one: '# hour', other: '# hours' })}`)
  const minutes = Math.floor(seconds / 60)
  return i18n._(msg`${plural(minutes, { one: '# minute', other: '# minutes' })}`)
}

/** The card's short lines, each left out when its number is nought. */
export function yearNumberLines(i18n: I18n, review: YearReview): string[] {
  return [
    review.daysRead > 0 ? daysReadLine(i18n, review.daysRead) : null,
    review.longestRun > 0 ? runLine(i18n, review.longestRun) : null,
    review.finished.length > 0 ? booksFinishedLine(i18n, review.finished.length) : null,
    review.highlights > 0 ? highlightsLine(i18n, review.highlights) : null,
  ].filter((line) => line !== null)
}
