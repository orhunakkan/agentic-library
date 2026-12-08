import { endpoint } from '../lib/endpoint.ts'
import { isInt, isObject, only } from '../lib/json-shape.ts'

/**
 * The books page's search of Project Gutenberg's free books. Folio's server searches and downloads; the browser
 * imports the file it is handed like any file the reader picks.
 */

export interface GutenbergBook {
  id: number
  title: string
  author: string | null
}

export const GUTENBERG_QUERY_MIN = 2
export const GUTENBERG_QUERY_MAX = 200
/** The last page of results Folio asks for: 500 books, past which a reader should search for something narrower. */
export const GUTENBERG_PAGE_MAX = 20
/** The largest book number Folio asks Gutenberg for; its catalogue is near 80,000. */
export const GUTENBERG_ID_MAX = 999_999
export const GUTENBERG_BODY_MAX = 1024

export interface GutenbergSearchBody {
  query: string
  page?: number
}

export interface GutenbergSearchAnswer {
  books: GutenbergBook[]
  /** Whether Gutenberg has another page of results. */
  next: boolean
}

export interface GutenbergFileBody {
  id: number
}

export type GutenbergErrorCode =
  | 'signed_out'
  | 'invalid'
  | 'not_found'
  | 'failed'
  | 'limited'
  | 'busy'
  | 'unavailable'
  | 'too_large'

export type GutenbergRefusal =
  | { error: Exclude<GutenbergErrorCode, 'limited'> }
  | {
      error: 'limited'
      /** When the reader may search or download again. */
      retryAt: string
    }

export function parseGutenbergSearch(value: unknown): { query: string; page: number } | null {
  if (!isObject(value) || !only(value, ['query', 'page']) || typeof value.query !== 'string') return null
  const query = value.query.trim()
  if (query.length < GUTENBERG_QUERY_MIN || query.length > GUTENBERG_QUERY_MAX) return null
  if (value.page === undefined) return { query, page: 1 }
  return isInt(value.page, 1, GUTENBERG_PAGE_MAX) ? { query, page: value.page } : null
}

export function parseGutenbergFile(value: unknown): GutenbergFileBody | null {
  if (!isObject(value) || !only(value, ['id'])) return null
  return isInt(value.id, 1, GUTENBERG_ID_MAX) ? { id: value.id } : null
}

export const gutenbergFileName = (id: number) => `pg${id}.epub`

/** One page of Gutenberg's search. */
export const GUTENBERG_SEARCH = endpoint<GutenbergSearchBody, GutenbergSearchAnswer, GutenbergRefusal>()({
  path: '/account/books/gutenberg/search',
  parse: parseGutenbergSearch,
})

/** One book's EPUB, answered as the file's bytes, not JSON; refused as JSON like the search. */
export const GUTENBERG_FILE = endpoint<GutenbergFileBody, never, GutenbergRefusal>()({
  path: '/account/books/gutenberg/file',
  parse: parseGutenbergFile,
})
