import type { LibraryStatusFilter } from '~/client/features/library/library-view'
import { READER_SHELF_HUE } from '~/shared/content/hues'
import type { Shelf, ShelfBook } from '~/shared/content/library'
import { matchesQuery } from '~/shared/lib/search'
import type { Stars } from '~/shared/ratings/ratings'
import type { ReadingStatus } from '~/shared/reading-status/status'
import { isSmartShelf, type ShelfView } from '~/shared/shelves/contract'
import { shelfFilter, shelfIdOf } from '~/shared/shelves/shelves'
import { type BookMarks, matchesRules } from '~/shared/shelves/smart-rules'

export type LibraryFilter = string

export function resolveFilter(filter: LibraryFilter, readerShelves: readonly ShelfView[]): LibraryFilter {
  if (!filter.startsWith('shelf-')) return filter
  const id = shelfIdOf(filter)
  return id !== null && readerShelves.some((s) => s.id === id) ? filter : 'all'
}

/** What the library page knows of each book for a smart shelf's rules: its status, its stars, and whether it's an article. */
export function libraryMarks(
  statuses: Readonly<Record<string, ReadingStatus>>,
  stars: Readonly<Record<string, Stars>>,
  articles: Shelf | null,
): BookMarks {
  const articleSlugs = new Set(articles?.books.map((b) => b.slug))
  return {
    status: (slug) => statuses[slug] ?? null,
    stars: (slug) => stars[slug] ?? null,
    isArticle: (slug) => articleSlugs.has(slug),
  }
}

const NO_MARKS = libraryMarks({}, {}, null)

interface Found {
  book: ShelfBook
  series: string
}

/** Every book the page holds, once each by slug, in the order of `allShelves`, with the title of its first row. */
function booksBySlug(allShelves: readonly Shelf[]): Map<string, Found> {
  const found = new Map<string, Found>()
  for (const row of allShelves)
    for (const book of row.books) if (!found.has(book.slug)) found.set(book.slug, { book, series: row.title })
  return found
}

const matchesSearch = (query: string, { book, series }: Found) =>
  matchesQuery(query, [book.title, book.author, series, book.series?.name ?? ''])

function readerRow(shelf: ShelfView, books: ShelfBook[]): Shelf {
  return {
    slug: shelfFilter(shelf.id),
    title: shelf.name,
    description: '',
    collectionSlug: shelfFilter(shelf.id),
    kind: 'chapter',
    tone: 'default',
    hue: READER_SHELF_HUE,
    hasAudio: books.some((b) => b.hasAudio),
    books,
  }
}

export function shelfRowFor(shelf: ShelfView, allShelves: readonly Shelf[], query: string): Shelf {
  const found = booksBySlug(allShelves)
  const books = shelf.books.flatMap((slug) => {
    const hit = found.get(slug)
    return hit && matchesSearch(query, hit) ? [hit.book] : []
  })
  return readerRow(shelf, books)
}

/** A smart shelf's row: every book the page holds that meets its rules and the search, each once. */
export function smartShelfRow(shelf: ShelfView, allShelves: readonly Shelf[], query: string, marks: BookMarks): Shelf {
  const rules = shelf.rules ?? {}
  const books = [...booksBySlug(allShelves).values()]
    .filter((hit) => matchesRules(hit.book, rules, marks) && matchesSearch(query, hit))
    .map((hit) => hit.book)
  return readerRow(shelf, books)
}

export function filterShelves(
  shelves: readonly Shelf[],
  query: string,
  filter: LibraryFilter,
  readerShelves: readonly ShelfView[] = [],
  marks: BookMarks = NO_MARKS,
): Shelf[] {
  const id = shelfIdOf(filter)
  const reader = id === null ? undefined : readerShelves.find((s) => s.id === id)
  if (reader) {
    const row = isSmartShelf(reader)
      ? smartShelfRow(reader, shelves, query, marks)
      : shelfRowFor(reader, shelves, query)
    return row.books.length > 0 || query.trim() === '' ? [row] : []
  }
  return shelves.flatMap((shelf) => {
    if (filter !== 'all' && filter !== 'audio' && shelf.collectionSlug !== filter) return []
    const seriesMatches = query.trim() !== '' && matchesQuery(query, [shelf.title])
    const books = shelf.books.filter(
      (book) =>
        (filter !== 'audio' || book.hasAudio) &&
        (seriesMatches || matchesQuery(query, [book.title, book.author, book.series?.name ?? ''])),
    )
    return books.length > 0 ? [{ ...shelf, books }] : []
  })
}

/** The books whose reading status is `status` (none for `none`), by `statuses`, the reader's per book slug. */
export function filterByStatus(
  shelves: readonly Shelf[],
  status: LibraryStatusFilter,
  statuses: Readonly<Record<string, ReadingStatus>>,
): Shelf[] {
  const wanted = status === 'none' ? undefined : status
  return shelves.flatMap((shelf) => {
    const books = shelf.books.filter((book) => statuses[book.slug] === wanted)
    return books.length > 0 ? [{ ...shelf, books }] : []
  })
}

export function countBooks(shelves: readonly Shelf[]): number {
  return shelves.reduce((n, s) => n + s.books.length, 0)
}
