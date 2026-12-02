import '@tanstack/react-start/server-only'
import type { HighlightView } from '~/shared/highlights/group'
import type { BookPage } from '~/shared/highlights/page-text'
import { labelsFor, openTextBook } from '../books/book.ts'
import { type BookRef, slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { bookSummaries, highlightsPage, type PagedHighlight } from './store.ts'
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

export interface HighlightsFeed {
  items: FeedHighlight[]
  /** Where the next page starts, or null when this one is the last. */
  next: { at: string; id: string } | null
}

interface FeedBook {
  title: string
  pages: readonly BookPage[] | null
}

/** Each book in the page, opened once: its title and its pages, or no pages when the reader can no longer open it. */
async function feedBooks(db: Db, userId: number, refs: readonly BookRef[]): Promise<Map<string, FeedBook>> {
  const books = new Map<string, FeedBook>()
  const gone: BookRef[] = []
  for (const ref of refs) {
    const slug = slugOf(ref)
    if (books.has(slug)) continue
    const book = await openTextBook(db, userId, slug)
    if (book) books.set(slug, { title: book.title, pages: await book.pages() })
    else gone.push(ref)
  }
  const labels = gone.length ? await labelsFor(db, userId, gone) : new Map()
  for (const ref of gone) books.set(slugOf(ref), { title: labels.get(slugOf(ref))?.title ?? '', pages: null })
  return books
}

/**
 * One page of the reader's highlights, oldest change first, each resolved in its book as the Highlights page resolves
 * it (`toView` over the book's pages), so links and labels match. A highlight on a book the reader can no longer open
 * keeps its text, with no place.
 */
export async function highlightsFeed(
  db: Db,
  userId: number,
  query: { book: BookRef | null; after: string | null; cursor: { at: string; id: string } | null; limit: number },
): Promise<HighlightsFeed> {
  const rows = await highlightsPage(db, userId, query)
  const page = rows.slice(0, query.limit)
  const books = await feedBooks(
    db,
    userId,
    page.map((row) => row.book),
  )
  const last: PagedHighlight | undefined = page.at(-1)
  return {
    items: page.map((row) => {
      const book = books.get(slugOf(row.book))
      return { book: slugOf(row.book), bookTitle: book?.title ?? '', view: toView(row, book?.pages ?? null) }
    }),
    next: rows.length > query.limit && last ? { at: last.at, id: last.id } : null,
  }
}
