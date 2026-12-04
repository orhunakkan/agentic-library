/** The longest series name, in code points, as the `user_books.series` check allows. */
export const SERIES_MAX = 200

/** The text a number in a series may be, as an `<input pattern>`, which matches the whole value. */
export const SERIES_NUMBER_PATTERN = '\\s*\\d{1,4}(\\.\\d+)?\\s*'
const NUMBER = /^\d{1,4}(?:\.\d+)?$/

/** A book's number in its series: a decimal from 0 to 9999.99, rounded to two places, or null for anything else. */
export function parseSeriesNumber(text: string): number | null {
  const trimmed = text.trim()
  if (!NUMBER.test(trimmed)) return null
  const number = Math.round(Number(trimmed) * 100) / 100
  return number <= 9999.99 ? number : null
}

/** "2" or "1.5": the number as a reader writes it, without trailing zeros. */
export const seriesNumberText = (number: number): string => String(Math.round(number * 100) / 100)

/** "Book 2 of The Expanse", or "Part of The Expanse" when the book has no number. */
export const seriesLine = (name: string, number: number | null): string =>
  number === null ? `Part of ${name}` : `Book ${seriesNumberText(number)} of ${name}`
