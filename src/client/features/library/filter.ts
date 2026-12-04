import type { LibraryStatusFilter } from '~/client/features/library/library-view'
import { READER_SHELF_HUE } from '~/shared/content/hues'
import type { Shelf, ShelfBook } from '~/shared/content/library'
import { matchesQuery } from '~/shared/lib/search'
import type { ReadingStatus } from '~/shared/reading-status/status'
import type { ShelfView } from '~/shared/shelves/contract'
import { shelfFilter, shelfIdOf } from '~/shared/shelves/shelves'

export type LibraryFilter = string

export function resolveFilter(filter: LibraryFilter, readerShelves: readonly ShelfView[]): LibraryFilter {
  if (!filter.startsWith('shelf-')) return filter
  const id = shelfIdOf(filter)
  return id !== null && readerShelves.some((s) => s.id === id) ? filter : 'all'
}

export function shelfRowFor(shelf: ShelfView, allShelves: readonly Shelf[], query: string): Shelf {
  const found = new Map<string, { book: ShelfBook; series: string }>()
  for (const row of allShelves) for (const book of row.books) found.set(book.slug, { book, series: row.title })
  const books = shelf.books.flatMap((slug) => {
    const hit = found.get(slug)
    return hit && matchesQuery(query, [hit.book.title, hit.book.author, hit.series, hit.book.series?.name ?? ''])
      ? [hit.book]
      : []
  })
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

export function filterShelves(
  shelves: readonly Shelf[],
  query: string,
  filter: LibraryFilter,
  readerShelves: readonly ShelfView[] = [],
): Shelf[] {
  const id = shelfIdOf(filter)
  const reader = id === null ? undefined : readerShelves.find((s) => s.id === id)
  if (reader) {
    const row = shelfRowFor(reader, shelves, query)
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
