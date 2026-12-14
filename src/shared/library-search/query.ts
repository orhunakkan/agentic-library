import type { BookSearchHit } from '../content/book-search.ts'
import { searchText } from '../lib/search.ts'

/** The most words of a query that are searched for; the rest are ignored. */
export const MAX_QUERY_WORDS = 8

/** The longest query the palette's text search sends. */
export const MAX_LIBRARY_QUERY = 120

/**
 * The words of a library search, as Postgres is asked for them: split by `searchText`, as the index is, without words
 * of one character or repeats, and no more than the first 8.
 */
export function libraryQueryWords(input: string): string[] {
  const words = searchText(input)
    .split(' ')
    .filter((word) => [...word].length > 1)
  return [...new Set(words)].slice(0, MAX_QUERY_WORDS)
}

/**
 * The text for to_tsquery('simple', …), or null when nothing is left to search for. Each word is a prefix: all of them
 * must be on a page (`all`, the palette's), or any one (`any`, for a question). Only letters and digits reach it, so it
 * is never malformed.
 */
export function libraryTsQuery(input: string, options: { match?: 'all' | 'any' } = {}): string | null {
  const words = libraryQueryWords(input)
  if (words.length === 0) return null
  return words.map((word) => `'${word}':*`).join(options.match === 'any' ? ' | ' : ' & ')
}

/** A page of the reader's own books or articles that a text search found, as the ⌘K palette shows it. */
export interface LibraryHit {
  href: string
  kind: 'book' | 'article'
  bookTitle: string
  chapterTitle: string
  page: number
  snippet: BookSearchHit['snippet']
}
