import type { I18n } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatDate, formatList } from '~/shared/i18n/intl-format'
import type { YearReview } from '~/shared/reading-stats/year-review'

/** The year in review's words in the page's language; the card the server draws says them in `year-copy.ts`. */

export const yearTitleText = (i18n: I18n, year: number, complete: boolean): string =>
  i18n._(complete ? msg`Your ${year} in reading` : msg`Your ${year} so far`)

export const daysText = (i18n: I18n, days: number): string =>
  i18n._(msg`${plural(days, { one: '# day', other: '# days' })}`)

export const runText = (i18n: I18n, days: number): string =>
  i18n._(msg`${plural(days, { one: '# day in a row', other: '# days in a row' })}`)

export function busiestMonthText(i18n: I18n, month: number): string {
  const name = formatDate(i18n.locale, Date.UTC(2000, month - 1, 15), { month: 'long', timeZone: 'UTC' })
  return i18n._(msg`Most in ${name}`)
}

/** How many books were finished, with how many of them were re-reads after, when some were. */
export function booksFinishedText(i18n: I18n, books: number, rereads: number): string {
  if (rereads === 0) return i18n._(msg`${plural(books, { one: '# book', other: '# books' })}`)
  const again = i18n._(msg`${plural(rereads, { one: '(# re-read)', other: '(# re-reads)' })}`)
  return i18n._(msg`${plural(books, { one: `# book ${again}`, other: `# books ${again}` })}`)
}

export const highlightsText = (i18n: I18n, highlights: number): string =>
  i18n._(msg`${plural(highlights, { one: '# highlight', other: '# highlights' })}`)

export const yearEmptyText = (i18n: I18n, year: number, complete: boolean): string =>
  i18n._(
    complete
      ? msg`Nothing read in ${year}.`
      : msg`Nothing read in ${year} yet. Time you spend reading while signed in shows here.`,
  )

export const noBooksFinishedText = (i18n: I18n, year: number): string => i18n._(msg`No books finished in ${year}.`)

/** The card's time: whole hours, or whole minutes under an hour. */
function cardTimeText(i18n: I18n, seconds: number): string {
  const hours = Math.floor(seconds / 3_600)
  return hours >= 1
    ? i18n._(msg`${plural(hours, { one: '# hour', other: '# hours' })}`)
    : i18n._(msg`${plural(Math.floor(seconds / 60), { one: '# minute', other: '# minutes' })}`)
}

/** The image's alt text: what the card says, with the most-highlighted book only when the card names books. */
export function yearImageAltText(i18n: I18n, review: YearReview, titles: boolean): string {
  const time = cardTimeText(i18n, review.readingSeconds + review.listeningSeconds)
  const lines = [
    i18n._(msg`${time} reading and listening`),
    review.daysRead > 0
      ? i18n._(msg`${plural(review.daysRead, { one: '# day with reading', other: '# days with reading' })}`)
      : null,
    review.longestRun > 0 ? runText(i18n, review.longestRun) : null,
    review.finished.length > 0
      ? i18n._(msg`${plural(review.finished.length, { one: '# book finished', other: '# books finished' })}`)
      : null,
    review.highlights > 0 ? highlightsText(i18n, review.highlights) : null,
  ].filter((line) => line !== null)
  const title = yearTitleText(i18n, review.year, review.complete)
  /** A list of units, which English writes with commas alone, as the card's alt text always has: “2 hours, 5 days”. */
  const list = formatList(i18n.locale, lines, { type: 'unit', style: 'short' })
  const numbers = i18n._(msg`${title}: ${list}.`)
  const most = review.mostHighlighted
  if (!titles || !most) return numbers
  const { title: book } = most
  return i18n._(msg`${numbers} Most highlighted: ${book}.`)
}
