import { CONTROL } from './details.ts'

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

/** A series' name as one line: control characters and bidi controls dropped, spaces collapsed; null when empty. */
export function cleanSeriesName(value: string | null | undefined): string | null {
  const name = (value ?? '').normalize('NFC').replace(CONTROL, '').replace(/\s+/g, ' ').trim()
  return name || null
}

/** A name from a book's own metadata, cut to `SERIES_MAX` code points rather than refused. */
export function seriesNameFrom(value: string | null | undefined): string | null {
  const name = cleanSeriesName(value)
  return name && (Array.from(name).slice(0, SERIES_MAX).join('').trim() || null)
}

/** The series and number an importer sends: the name trimmed, and no number without a name, which the server refuses. */
export function seriesForUpload(details: { series: string | null; seriesNumber: number | null }) {
  const series = details.series?.trim() || null
  return { series, seriesNumber: series ? details.seriesNumber : null }
}
