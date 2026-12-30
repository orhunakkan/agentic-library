import { isTextDirection, type TextDirection } from '../../shared/content/direction.ts'
import { AUTHOR_MAX, cleanText, LANGUAGE_TAG, TITLE_MAX } from '../../shared/import/blocks.ts'
import { type BookDetails, cleanDescription } from '../../shared/import/details.ts'
import { normalizeIsbn } from '../../shared/import/isbn.ts'
import { DESCRIPTION_MAX, PUBLISHER_MAX } from '../../shared/import/limits.ts'
import { parseSeriesNumber, SERIES_MAX } from '../../shared/import/series.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isObject, only } from '../../shared/lib/json-shape.ts'

/**
 * The details form's answer. `language`, `textDirection` and `vertical` are left out when the form had no such fields,
 * as a page opened before they were added posts, and then stay as they are. A direction of null follows the book and its
 * language. The form asks for a direction or vertical text in one field, so each answer settles both.
 */
export type DetailsForm =
  | {
      intent: 'details'
      title: string
      author: string
      details: BookDetails
      language?: string
      textDirection?: TextDirection | null
      vertical?: boolean
    }
  | { intent: 'remove-cover' }
  | { problem: 'invalid' | 'invalid-isbn' | 'too-long' }

const FORM_FIELDS = new Set([
  'intent',
  'title',
  'author',
  'description',
  'isbn',
  'publisher',
  'year',
  'series',
  'series_number',
  'language',
  'direction',
])

/** The longest language tag stored, as checkBookUpload takes it. */
const LANGUAGE_MAX = 35

const line = (value: string) => cleanText(value).replace(/\s+/g, ' ').trim()

function readFormField(form: FormData, name: string): string | null {
  const values = form.getAll(name)
  if (values.length > 1) return null
  const value = values[0] ?? ''
  return typeof value === 'string' ? value : null
}

interface CoreFields {
  title: string
  author: string
  description: string
  isbn: string
  publisher: string
  year: string
  series: string
  seriesNumber: string
}

function readCoreFields(form: FormData): CoreFields | null {
  const title = readFormField(form, 'title')
  const author = readFormField(form, 'author')
  const description = readFormField(form, 'description')
  const isbn = readFormField(form, 'isbn')
  const publisher = readFormField(form, 'publisher')
  const year = readFormField(form, 'year')
  const series = readFormField(form, 'series')
  const seriesNumber = readFormField(form, 'series_number')
  if (
    title === null ||
    author === null ||
    description === null ||
    isbn === null ||
    publisher === null ||
    year === null ||
    series === null ||
    seriesNumber === null
  )
    return null
  return { title, author, description, isbn, publisher, year, series, seriesNumber }
}

function parsePublishedYear(raw: string, now: Date): number | null | 'invalid' {
  const yearText = raw.trim()
  if (!yearText) return null
  if (!/^\d{1,4}$/.test(yearText)) return 'invalid'
  const year = Number(yearText)
  return year >= 1 && year <= now.getUTCFullYear() + 1 ? year : 'invalid'
}

interface ReadingOptions {
  language?: string
  textDirection?: TextDirection | null
  vertical?: boolean
}

function parseReadingOptions(form: FormData): ReadingOptions | null {
  const reading: ReadingOptions = {}
  if (form.has('language')) {
    const language = readFormField(form, 'language')?.trim() ?? ''
    if (language.length > LANGUAGE_MAX || !LANGUAGE_TAG.test(language)) return null
    reading.language = language
  }
  if (form.has('direction')) {
    const direction = readFormField(form, 'direction')
    if (direction !== 'auto' && direction !== 'vertical' && !isTextDirection(direction)) return null
    reading.textDirection = isTextDirection(direction) ? direction : null
    reading.vertical = direction === 'vertical'
  }
  return reading
}

export function parseDetailsForm(form: FormData, now = new Date()): DetailsForm {
  for (const key of form.keys()) if (!FORM_FIELDS.has(key)) return { problem: 'invalid' }
  const intent = readFormField(form, 'intent')
  if (intent === 'remove-cover') return { intent: 'remove-cover' }
  if (intent !== 'details') return { problem: 'invalid' }

  const core = readCoreFields(form)
  if (!core) return { problem: 'invalid' }
  const title = line(core.title)
  const author = line(core.author)
  if (!title || !author || codePointCount(title) > TITLE_MAX || codePointCount(author) > AUTHOR_MAX)
    return { problem: 'invalid' }

  const description = cleanDescription(core.description, { cap: false })
  if (description && description.length > DESCRIPTION_MAX) return { problem: 'too-long' }
  const isbnText = core.isbn.trim()
  const isbn = isbnText ? normalizeIsbn(isbnText) : null
  if (isbnText && !isbn) return { problem: 'invalid-isbn' }
  const publisher = line(core.publisher) || null
  if (publisher && codePointCount(publisher) > PUBLISHER_MAX) return { problem: 'invalid' }
  const publishedYear = parsePublishedYear(core.year, now)
  if (publishedYear === 'invalid') return { problem: 'invalid' }
  const series = line(core.series) || null
  if (series && codePointCount(series) > SERIES_MAX) return { problem: 'invalid' }
  const numberText = core.seriesNumber.trim()
  const parsedNumber = numberText ? parseSeriesNumber(numberText) : null
  if (numberText && parsedNumber === null) return { problem: 'invalid' }
  /** A number needs a name, so a number left beside an emptied series goes with it. */
  const seriesNumber = series ? parsedNumber : null

  const reading = parseReadingOptions(form)
  if (!reading) return { problem: 'invalid' }
  return {
    intent: 'details',
    title,
    author,
    details: { description, isbn, publisher, publishedYear, series, seriesNumber },
    ...reading,
  }
}

export type LookupQuery = { by: 'isbn'; isbn: string } | { by: 'title'; title: string; author: string }

export function parseLookup(value: unknown): LookupQuery | null {
  if (!isObject(value) || !only(value, ['title', 'author', 'isbn'])) return null
  const { title, author, isbn } = value
  if ([title, author, isbn].some((v) => v !== undefined && v !== null && typeof v !== 'string')) return null
  const isbn13 = typeof isbn === 'string' && isbn.trim() ? normalizeIsbn(isbn) : null
  if (isbn13) return { by: 'isbn', isbn: isbn13 }
  const t = typeof title === 'string' ? line(title) : ''
  const a = typeof author === 'string' ? line(author) : ''
  if (!t || codePointCount(t) > TITLE_MAX || codePointCount(a) > AUTHOR_MAX) return null
  return { by: 'title', title: t, author: a }
}

/** The match the reader chose, on the site it is from, and what to use from it. */
export type ApplyInput = { useCover: boolean; useDescription: boolean } & (
  | { source: 'open-library'; work: string; coverId: number | null }
  | { source: 'google-books'; volume: string }
)

export const WORK_ID = /^OL\d{1,12}W$/
/** A Google Books volume's id. */
export const VOLUME_ID = /^[A-Za-z0-9_-]{12}$/

/** A body with no `source` is an Open Library match, as a page opened before Google Books was added sends it. */
export function parseApply(value: unknown): ApplyInput | null {
  if (!isObject(value)) return null
  const { source = 'open-library', useCover, useDescription } = value
  if (typeof useCover !== 'boolean' || typeof useDescription !== 'boolean') return null
  if (source === 'google-books') {
    const { volume } = value
    if (!only(value, ['source', 'volume', 'useCover', 'useDescription'])) return null
    if (typeof volume !== 'string' || !VOLUME_ID.test(volume)) return null
    return { source, volume, useCover, useDescription }
  }
  if (source !== 'open-library') return null
  if (!only(value, ['source', 'work', 'coverId', 'useCover', 'useDescription'])) return null
  const { work, coverId } = value
  if (typeof work !== 'string' || !WORK_ID.test(work)) return null
  if (coverId !== null && coverId !== undefined) {
    if (typeof coverId !== 'number' || !Number.isSafeInteger(coverId) || coverId < 1) return null
  }
  return { source, work, coverId: typeof coverId === 'number' ? coverId : null, useCover, useDescription }
}
