import '@tanstack/react-start/server-only'
import { type HighlightColor, knownColor } from '~/shared/highlights/colors'
import { type HighlightFilter, isFiltering, matchesHighlight } from '~/shared/highlights/filter'
import { MAX_SEARCH_HITS } from '~/shared/highlights/limits'
import { hasKey } from '../api-keys.ts'
import { sessionForRequest } from '../auth.ts'
import { labelRows } from '../books/book.ts'
import { type Db, getDb } from '../db.ts'
import { catchUpReadwise } from '../readwise/schedule.ts'
import { type BookHighlights, highlightsFor } from './resolve.ts'
import { bookSummaries, listForSearch } from './store.ts'

/** One highlight found by a search across books, with the book it is in. */
export interface HighlightHit {
  id: string
  color: HighlightColor
  text: string
  note: string | null
  updatedAt: string
  book: { slug: string; title: string; author: string; removed: boolean }
}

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
  | { kind: 'all'; books: HighlightsSummary[]; readwise: boolean }
  | { kind: 'search'; filter: HighlightFilter; hits: HighlightHit[]; more: boolean }

/**
 * The Highlights page for the signed-in reader: one book's highlights, narrowed by `filter`, with `total` counting
 * them all; with no book, the highlights in every book that match a filter, or with no filter the books that have
 * highlights.
 */
export async function highlightsPageState(
  request: Request,
  book: string | undefined,
  filter: HighlightFilter,
): Promise<HighlightsPageState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  catchUpReadwise(session.userId)
  const db = getDb()
  if (book) {
    const found = await highlightsFor(db, session.userId, book)
    if (!found) return { kind: 'not_found' }
    const highlights = found.highlights.filter((highlight) => matchesHighlight(filter, highlight))
    return { kind: 'book', ...found, highlights, total: found.highlights.length }
  }
  if (isFiltering(filter)) return { kind: 'search', filter, ...(await searchEveryBook(db, session.userId, filter)) }
  const labelled = await labelRows(db, session.userId, await bookSummaries(db, session.userId), (s) => s.book)
  const books = labelled.map(({ row, slug, label: { title, author, removed } }): HighlightsSummary => {
    const { highlights, notes, updatedAt } = row
    return { slug, title, author, removed, highlights, notes, updatedAt: updatedAt.toISOString() }
  })
  return { kind: 'all', books, readwise: await hasKey(db, session.userId, 'readwise') }
}

/**
 * The reader's highlights in every book that match `filter`, newest changed first, at most `MAX_SEARCH_HITS`. A
 * private book that is gone or not ready drops out with its rows, so the cap counts only highlights the page can show.
 */
async function searchEveryBook(
  db: Db,
  userId: number,
  filter: HighlightFilter,
): Promise<{ hits: HighlightHit[]; more: boolean }> {
  const rows = await listForSearch(db, userId, { color: filter.color, noted: filter.noted })
  const matching = rows.filter((row) => matchesHighlight(filter, { text: row.exact, note: row.note, color: row.color }))
  const labelled = await labelRows(db, userId, matching, (row) => row.book)
  const hits = labelled.slice(0, MAX_SEARCH_HITS).map(
    ({ row, slug, label: { title, author, removed } }): HighlightHit => ({
      id: row.id,
      color: knownColor(row.color),
      text: row.exact,
      note: row.note,
      updatedAt: row.updatedAt.toISOString(),
      book: { slug, title, author, removed },
    }),
  )
  return { hits, more: labelled.length > MAX_SEARCH_HITS }
}
