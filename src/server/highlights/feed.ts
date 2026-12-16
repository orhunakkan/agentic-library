import '@tanstack/react-start/server-only'
import type { HighlightView } from '~/shared/highlights/group'
import { type OpenedPages, openedPages } from '../books/opened.ts'
import { type BookRef, slugOf } from '../books/ref.ts'
import type { Db, PageCursor } from '../db.ts'
import { bookSummaries, changedSince, getHighlight, highlightsPage } from './store.ts'
import { toView } from './view.ts'

/** How many highlights the reader has in each book, by book slug: for the public API's book list. */
export async function highlightCounts(db: Db, userId: number): Promise<Map<string, number>> {
  const summaries = await bookSummaries(db, userId)
  return new Map(summaries.map((summary) => [slugOf(summary.book), summary.highlights]))
}

export interface FeedHighlight {
  book: string
  bookTitle: string
  view: HighlightView
}

/**
 * One of the reader's highlights, resolved as the feed resolves it, or null when they have no such one. `books` is as
 * `openedPages` takes it.
 */
export async function feedHighlight(
  db: Db,
  userId: number,
  id: string,
  books?: Map<string, OpenedPages>,
): Promise<FeedHighlight | null> {
  const row = await getHighlight(db, userId, id)
  if (!row) return null
  const slug = slugOf(row.book)
  const book = (await openedPages(db, userId, [row.book], books)).get(slug)
  return { book: slug, bookTitle: book?.title ?? '', view: toView(row, book?.pages ?? null) }
}

export interface HighlightsFeed {
  items: FeedHighlight[]
  /** Where the next page starts, or null when this one is the last. */
  next: PageCursor | null
}

/**
 * One page of the reader's highlights, oldest change first, each resolved in its book as the Highlights page resolves
 * it (`toView` over the book's pages), so links and labels match. A highlight on a book the reader can no longer open
 * keeps its text, with no place.
 */
export async function highlightsFeed(
  db: Db,
  userId: number,
  query: { book: BookRef | null; after: string | null; cursor: PageCursor | null; limit: number },
): Promise<HighlightsFeed> {
  const rows = await highlightsPage(db, userId, query)
  const page = rows.slice(0, query.limit)
  const books = await openedPages(
    db,
    userId,
    page.map((row) => row.book),
  )
  const last = page.at(-1)
  return {
    items: page.map((row) => {
      const book = books.get(slugOf(row.book))
      return { book: slugOf(row.book), bookTitle: book?.title ?? '', view: toView(row, book?.pages ?? null) }
    }),
    next: rows.length > query.limit && last ? { at: last.at, id: last.id } : null,
  }
}

/** A highlight changed since a cursor, resolved as the feed resolves it, with its book's title and author. */
export interface SettledChange {
  book: BookRef
  bookTitle: string
  bookAuthor: string
  view: HighlightView
  /** Its `updated_at` to the microsecond, for the next cursor. */
  at: string
}

/**
 * The reader's highlights changed after `cursor` that have settled for `settleSeconds` (see `changedSince`), oldest
 * change first, each book opened once. A highlight on a book the reader can no longer open keeps its text, with its
 * book's last known name and no place.
 */
export async function settledChanges(
  db: Db,
  userId: number,
  query: { cursor: PageCursor | null; now: Date | null; settleSeconds: number; limit: number },
): Promise<SettledChange[]> {
  const rows = await changedSince(db, userId, query)
  const books = await openedPages(
    db,
    userId,
    rows.map((row) => row.book),
  )
  return rows.map((row) => {
    const book = books.get(slugOf(row.book))
    return {
      book: row.book,
      bookTitle: book?.title ?? '',
      bookAuthor: book?.author ?? '',
      view: toView(row, book?.pages ?? null),
      at: row.at,
    }
  })
}
