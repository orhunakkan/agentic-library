import '@tanstack/react-start/server-only'
import type { ApiBook, ApiBookDetail, ApiPage } from '../../../shared/api/v1.ts'
import { isBookSlug, isPrivateBookSlug, privateBookHref, privateBookSlug } from '../../../shared/content/book-slug.ts'
import { bookHref } from '../../../shared/content/library.ts'
import { openBook } from '../../books/book.ts'
import { slugOf } from '../../books/ref.ts'
import type { Db } from '../../db.ts'
import { cardBooks } from '../../flashcards/store.ts'
import { highlightCounts } from '../../highlights/feed.ts'
import { listFinished } from '../../reading-status/store.ts'
import { listRemoved } from '../../removed-books/store.ts'
import { catalogueBooks } from '../../repository.ts'
import type { SmartShelfBook } from '../../shelves/smart-books.ts'
import { readingPlaces } from '../../sync/read.ts'
import { listReading } from '../../sync/store.ts'
import { listArticles, listBooks } from '../../user-books.ts'
import { absolute, apiRead, fail } from './gate.ts'
import { toApiPlace } from './progress.ts'

/** The most reading places read for one answer: one per book, far more than a reader's library holds. */
const MAX_PLACES = 10_000

/** A book in the list before the reader's progress and counts are added. */
type Entry = Omit<ApiBook, 'place' | 'finishedAt' | 'highlights' | 'cards'>

const iso = (date: Date) => date.toISOString()

async function mineEntries(db: Db, userId: number): Promise<Entry[]> {
  const [books, articles] = await Promise.all([listBooks(db, userId), listArticles(db, userId)])
  const entries: (Entry & { added: Date })[] = [
    ...books.map((book) => ({
      book: privateBookSlug(book.id),
      source: 'mine' as const,
      kind: book.format === 'audio' ? ('audiobook' as const) : ('book' as const),
      title: book.title,
      author: book.author,
      language: book.language,
      addedAt: iso(book.readyAt),
      url: absolute(privateBookHref(book.id)),
      articleUrl: null,
      archivedAt: null,
      added: book.readyAt,
    })),
    ...articles.map((article) => ({
      book: privateBookSlug(article.id),
      source: 'mine' as const,
      kind: 'article' as const,
      title: article.title,
      author: article.author,
      language: article.language,
      addedAt: iso(article.savedAt),
      url: absolute(privateBookHref(article.id)),
      articleUrl: article.url,
      archivedAt: article.archivedAt && iso(article.archivedAt),
      added: article.savedAt,
    })),
  ]
  return entries.sort((a, b) => b.added.getTime() - a.added.getTime()).map(({ added: _, ...entry }) => entry)
}

async function catalogueEntries(exclusions: ReadonlySet<string>): Promise<Entry[]> {
  return [...(await catalogueBooks()).values()]
    .filter((meta) => !exclusions.has(meta.slug))
    .map((meta) => ({
      book: meta.slug,
      source: 'catalogue',
      kind: 'book',
      title: meta.title,
      author: meta.author,
      language: meta.language,
      addedAt: null,
      url: absolute(bookHref(meta)),
      articleUrl: null,
      archivedAt: null,
    }))
}

/** The books the list answers: the reader's own, then the catalogue's they haven't removed. */
async function listedEntries(db: Db, userId: number): Promise<Entry[]> {
  const exclusions = new Set(await listRemoved(db, userId))
  const [mine, catalogue] = await Promise.all([mineEntries(db, userId), catalogueEntries(exclusions)])
  return [...mine, ...catalogue]
}

/** Adds each book's place, when it was finished, and its highlight and card counts. */
async function withProgress(db: Db, userId: number, entries: readonly Entry[]): Promise<ApiBook[]> {
  const wanted = new Set(entries.map((entry) => entry.book))
  const [highlights, cards, finished, reading] = await Promise.all([
    highlightCounts(db, userId),
    cardBooks(db, userId, new Date()),
    listFinished(db, userId),
    listReading(db, userId, MAX_PLACES),
  ])
  const cardCounts = new Map(cards.map((cardBook) => [slugOf(cardBook.book), cardBook.cards]))
  const finishedAt = new Map(finished.map((row) => [slugOf(row.ref), iso(row.finishedAt)]))
  const rows = reading.filter((row) => wanted.has(slugOf(row.ref)))
  const places = new Map((await readingPlaces(db, userId, rows)).map((place) => [place.book, toApiPlace(place)]))
  return entries.map((entry) => ({
    ...entry,
    place: places.get(entry.book) ?? null,
    finishedAt: finishedAt.get(entry.book) ?? null,
    highlights: highlights.get(entry.book) ?? 0,
    cards: cardCounts.get(entry.book) ?? 0,
  }))
}

/**
 * The reader's books: their own books, audiobooks and articles, newest first, then the catalogue books they haven't
 * removed. Not paged, since a reader's own books are bounded by their storage; `next` is always null.
 */
export async function booksData(db: Db, userId: number): Promise<ApiPage<ApiBook>> {
  return { items: await withProgress(db, userId, await listedEntries(db, userId)), next: null }
}

/** Every book the list answers, in its order, as a smart shelf's rules look at them. */
export async function listedRuleBooks(db: Db, userId: number): Promise<SmartShelfBook[]> {
  const [entries, catalogue] = await Promise.all([listedEntries(db, userId), catalogueBooks()])
  return entries.map(({ book, author, kind }) => ({
    slug: book,
    author,
    isArticle: kind === 'article',
    hasAudio: kind === 'audiobook' || catalogue.get(book)?.audioDurationMs !== undefined,
  }))
}

/**
 * One book as the list answers it, or null when it isn't the reader's, isn't ready or isn't there. A catalogue book the
 * reader removed is still answered.
 */
export async function listedBook(db: Db, userId: number, slug: string): Promise<ApiBook | null> {
  if (!isBookSlug(slug)) return null
  const entries = isPrivateBookSlug(slug) ? await mineEntries(db, userId) : await catalogueEntries(new Set())
  const entry = entries.find((candidate) => candidate.book === slug)
  if (!entry) return null
  const [book] = await withProgress(db, userId, [entry])
  return book ?? null
}

/** One book with its chapters, or null when it isn't the reader's, isn't ready or isn't there. */
export async function bookData(db: Db, userId: number, slug: string): Promise<ApiBookDetail | null> {
  const opened = await openBook(db, userId, slug)
  const book = opened && (await listedBook(db, userId, slug))
  if (!book) return null
  const pages = opened.format === 'text' ? await opened.pages() : []
  const chapters = pages
    .filter((page, i) => i === 0 || pages[i - 1]?.chapterIndex !== page.chapterIndex)
    .map((page) => ({ title: page.chapterTitle, url: absolute(page.href) }))
  return { ...book, chapters }
}

export const handleBooks = (request: Request) =>
  apiRead(request, 'api books', async ({ session, db }) => booksData(db, session.userId))

export const handleBook = (request: Request, slug: string) =>
  apiRead(request, 'api book', async ({ session, db }) => {
    const book = await bookData(db, session.userId, slug)
    return book ?? fail(404, 'not_found')
  })
