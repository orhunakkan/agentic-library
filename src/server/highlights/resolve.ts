import '@tanstack/react-start/server-only'
import { type HighlightColor, knownColor } from '~/shared/highlights/colors'
import type { HighlightView } from '~/shared/highlights/group'
import { labelsFor, openTextBook, type TextBook } from '../books/book.ts'
import { openedPages } from '../books/opened.ts'
import { type BookRef, refFor, slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { getHighlight, type HighlightRow, highlightsById, listForBook } from './store.ts'
import { toView, toViews } from './view.ts'

export async function resolvedHighlights(db: Db, userId: number, book: TextBook): Promise<HighlightView[]> {
  const [rows, pages] = await Promise.all([listForBook(db, userId, book.ref), book.pages()])
  return toViews(rows, pages)
}

export interface BookHighlights {
  book: {
    slug: string
    title: string
    author: string
    removed: boolean
  }
  highlights: HighlightView[]
}

export async function highlightsFor(db: Db, userId: number, slug: string): Promise<BookHighlights | null> {
  const book = await openTextBook(db, userId, slug)
  if (book) {
    return {
      book: { slug, title: book.title, author: book.author, removed: false },
      highlights: await resolvedHighlights(db, userId, book),
    }
  }
  const ref = refFor(slug)
  if (ref.slug === null) return null
  const rows = await listForBook(db, userId, ref)
  const label = rows.length ? (await labelsFor(db, userId, [ref])).get(slug) : undefined
  if (!label) return null
  return {
    book: { slug, title: label.title, author: label.author, removed: label.removed },
    highlights: toViews(rows, null),
  }
}

/** The reader's highlight `id` as stored, when it is in `book`; null when it isn't theirs or is in another book. */
export async function highlightInBook(db: Db, userId: number, book: BookRef, id: string): Promise<HighlightRow | null> {
  const highlight = await getHighlight(db, userId, id)
  return highlight && slugOf(highlight.book) === slugOf(book) ? highlight : null
}

/** What a quote card shows of a highlight: its passage and colour, and its book's title and author. */
export interface HighlightQuote {
  text: string
  color: HighlightColor
  title: string
  author: string
}

/** The reader's highlight `id` as a quote card shows it, never with its note; null when it isn't theirs. */
export async function highlightQuote(db: Db, userId: number, id: string): Promise<HighlightQuote | null> {
  const highlight = await getHighlight(db, userId, id)
  if (!highlight) return null
  const label = (await labelsFor(db, userId, [highlight.book])).get(slugOf(highlight.book))
  return {
    text: highlight.exact,
    color: knownColor(highlight.color),
    title: label?.title ?? '',
    author: label?.author ?? '',
  }
}

/** A highlight resolved in its book, with the book's slug, title and author. */
export interface ResolvedHighlight {
  book: { slug: string; title: string; author: string }
  view: HighlightView
}

/**
 * The reader's highlights `ids`, in that order, each resolved in its book as the Highlights page resolves it, each
 * book opened once. An id that is no longer theirs, or was deleted, is left out; a highlight on a book the reader can
 * no longer open keeps its text, with no place.
 */
export async function resolvedById(db: Db, userId: number, ids: readonly string[]): Promise<ResolvedHighlight[]> {
  const rows = await highlightsById(db, userId, ids)
  const books = await openedPages(
    db,
    userId,
    rows.map((row) => row.book),
  )
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => {
    const row = byId.get(id)
    if (!row) return []
    const slug = slugOf(row.book)
    const book = books.get(slug)
    return [
      {
        book: { slug, title: book?.title ?? '', author: book?.author ?? '' },
        view: toView(row, book?.pages ?? null),
      },
    ]
  })
}
