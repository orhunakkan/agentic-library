import '@tanstack/react-start/server-only'
import { type HighlightFilter, matchesHighlight } from '~/shared/highlights/filter'
import { sessionForRequest } from '../auth.ts'
import { labelRows } from '../books/book.ts'
import { getDb } from '../db.ts'
import { type BookHighlights, highlightsFor } from './resolve.ts'
import { bookSummaries } from './store.ts'

export interface HighlightsSummary {
  slug: string
  title: string
  author: string
  removed: boolean
  highlights: number
  notes: number
  updatedAt: string
}

export type HighlightsPageState =
  | { kind: 'signed_out' }
  | { kind: 'not_found' }
  | ({ kind: 'book'; total: number } & BookHighlights)
  | { kind: 'all'; books: HighlightsSummary[] }

/**
 * The Highlights page for the signed-in reader: one book's highlights, narrowed by `filter`, with `total` counting
 * them all; or, with no book, the books that have highlights.
 */
export async function highlightsPageState(
  request: Request,
  book: string | undefined,
  filter: HighlightFilter,
): Promise<HighlightsPageState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  const db = getDb()
  if (book) {
    const found = await highlightsFor(db, session.userId, book)
    if (!found) return { kind: 'not_found' }
    const highlights = found.highlights.filter((highlight) => matchesHighlight(filter, highlight))
    return { kind: 'book', ...found, highlights, total: found.highlights.length }
  }
  const labelled = await labelRows(db, session.userId, await bookSummaries(db, session.userId), (s) => s.book)
  const books = labelled.map(({ row, slug, label: { title, author, removed } }): HighlightsSummary => {
    const { highlights, notes, updatedAt } = row
    return { slug, title, author, removed, highlights, notes, updatedAt: updatedAt.toISOString() }
  })
  return { kind: 'all', books }
}
