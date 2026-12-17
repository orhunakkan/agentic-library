import { CONTROL, cleanDescription, oneLine } from '../../shared/import/details.ts'
import { normalizeIsbn } from '../../shared/import/isbn.ts'
import { PUBLISHER_MAX } from '../../shared/import/limits.ts'
import { parseSeriesNumber, SERIES_MAX, seriesNameFrom } from '../../shared/import/series.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { WORK_ID } from './input.ts'

/** The one edition of a work that fits what was asked for, such as the one with the ISBN. */
export interface OpenLibraryEdition {
  title: string | null
  subtitle: string | null
  publisher: string | null
  /** Its ISBNs, each as an ISBN-13. */
  isbns: string[]
}

export interface OpenLibraryMatch {
  work: string
  title: string
  subtitle: string | null
  author: string | null
  /** The work's other authors, and the other names its authors go by. */
  otherAuthors: string[]
  year: number | null
  coverId: number | null
  /** The series it is in, when it is in only one, and its number there. */
  series: string | null
  seriesNumber: number | null
  edition: OpenLibraryEdition | null
}

export const MAX_MATCHES = 5
/** The last year a book can be stored with (`user_books.published_year`). */
const LAST_YEAR = 2100

/**
 * A text field on one line, cut to `max` code points; null when it is empty or isn't text. Control characters and
 * halves of a surrogate pair are dropped, as the text may be stored and Postgres refuses them.
 */
export function fieldText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const line = oneLine(
    value
      .replace(/\s/g, ' ')
      .replace(CONTROL, '')
      .replace(/\p{Surrogate}/gu, ''),
  )
  return line && oneLine(Array.from(line).slice(0, max).join(''))
}

/** The text fields of a list, without the ones that are empty or aren't text; none when it isn't a list. */
export const fieldTexts = (value: unknown, max: number): string[] =>
  (Array.isArray(value) ? value : []).map((text: unknown) => fieldText(text, max)).filter((text) => text !== null)

/** The only item of a list, or undefined. */
const onlyItem = (value: unknown): unknown => (Array.isArray(value) && value.length === 1 ? value[0] : undefined)

/** A work in two series gives neither, and a position that is a range, such as "1-3", no number. */
function seriesOf(doc: Record<string, unknown>): { series: string | null; seriesNumber: number | null } {
  const series = seriesNameFrom(fieldText(onlyItem(doc.series_name), SERIES_MAX))
  const position = onlyItem(doc.series_position)
  return { series, seriesNumber: series && typeof position === 'string' ? parseSeriesNumber(position) : null }
}

function editionOf(editions: unknown): OpenLibraryEdition | null {
  const [edition]: unknown[] = isObject(editions) && Array.isArray(editions.docs) ? editions.docs : []
  if (!isObject(edition)) return null
  return {
    title: fieldText(edition.title, 300),
    subtitle: fieldText(edition.subtitle, 300),
    publisher: fieldTexts(edition.publisher, PUBLISHER_MAX)[0] ?? null,
    isbns: [...new Set(fieldTexts(edition.isbn, 40).map(normalizeIsbn))].filter((isbn) => isbn !== null),
  }
}

const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null

export function parseSearch(json: unknown): OpenLibraryMatch[] {
  const docs = isObject(json) && Array.isArray(json.docs) ? json.docs : []
  const matches: OpenLibraryMatch[] = []
  for (const doc of docs) {
    if (matches.length >= MAX_MATCHES) break
    if (!isObject(doc) || typeof doc.key !== 'string') continue
    const work = doc.key.replace(/^\/works\//, '')
    const title = fieldText(doc.title, 300)
    if (!WORK_ID.test(work) || !title) continue
    const [author = null, ...others] = fieldTexts(doc.author_name, 200)
    const year = positive(doc.first_publish_year)
    matches.push({
      work,
      title,
      subtitle: fieldText(doc.subtitle, 300),
      author,
      otherAuthors: [...others, ...fieldTexts(doc.author_alternative_name, 200)],
      year: year && year <= LAST_YEAR ? year : null,
      coverId: positive(doc.cover_i),
      ...seriesOf(doc),
      edition: editionOf(doc.editions),
    })
  }
  return matches
}

/** A work's description, which Open Library gives as a string or as a `{ type, value }` text object. */
function descriptionText(raw: unknown): string | null {
  if (typeof raw === 'string') return raw
  if (isObject(raw) && typeof raw.value === 'string') return raw.value
  return null
}

export function parseWork(json: unknown): { description: string | null } {
  if (!isObject(json)) return { description: null }
  return { description: cleanDescription(descriptionText(json.description)) }
}
