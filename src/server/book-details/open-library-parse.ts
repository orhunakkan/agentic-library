import { cleanDescription } from '../../shared/import/details.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { WORK_ID } from './input.ts'

export interface OpenLibraryMatch {
  work: string
  title: string
  author: string | null
  year: number | null
  coverId: number | null
}

export const MAX_MATCHES = 5
/** The last year a book can be stored with (`user_books.published_year`). */
const LAST_YEAR = 2100

/** A text field on one line, cut to `max`; null when it is empty or isn't text. */
export const fieldText = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, max) : null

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
    const authors = Array.isArray(doc.author_name) ? doc.author_name : []
    const year = positive(doc.first_publish_year)
    matches.push({
      work,
      title,
      author: fieldText(authors[0], 200),
      year: year && year <= LAST_YEAR ? year : null,
      coverId: positive(doc.cover_i),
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
