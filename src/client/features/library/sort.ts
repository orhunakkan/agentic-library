import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { Shelf, ShelfBook } from '~/shared/content/library'
import { naturalOrder } from '~/shared/lib/natural-order'

/** The orders the library's Sort menu offers for the books inside each shelf. Shelf order is the default. */
export const LIBRARY_SORTS = ['shelf', 'recent', 'title', 'author', 'series'] as const

export type LibrarySort = (typeof LIBRARY_SORTS)[number]

export const SORT_LABELS: Record<LibrarySort, MessageDescriptor> = {
  shelf: msg`Shelf order`,
  recent: msg`Recently read`,
  title: msg`Title`,
  author: msg`Author`,
  series: msg`Series`,
}

export function isLibrarySort(value: unknown): value is LibrarySort {
  return LIBRARY_SORTS.some((sort) => sort === value)
}

const byTitle = (a: ShelfBook, b: ShelfBook) => naturalOrder.compare(a.title, b.title)
const byAuthor = (a: ShelfBook, b: ShelfBook) => naturalOrder.compare(a.author, b.author) || byTitle(a, b)

/** Books in a series first, by series, then number with none last, then title; the rest keep their shelf order. */
function bySeries(a: ShelfBook, b: ShelfBook): number {
  if (!a.series) return b.series ? 1 : 0
  if (!b.series) return -1
  const numbers =
    a.series.number === null || b.series.number === null
      ? Number(a.series.number === null) - Number(b.series.number === null)
      : a.series.number - b.series.number
  return naturalOrder.compare(a.series.name, b.series.name) || numbers || byTitle(a, b)
}

function compareFor(sort: Exclude<LibrarySort, 'shelf'>, recent: ReadonlyMap<string, number>) {
  if (sort === 'title') return byTitle
  if (sort === 'author') return byAuthor
  if (sort === 'series') return bySeries
  return (a: ShelfBook, b: ShelfBook) => (recent.get(b.slug) ?? -1) - (recent.get(a.slug) ?? -1)
}

/**
 * Sorts the books inside each shelf and keeps the shelves in their order. Title and author sort by the name as written,
 * with ties left in shelf order. Recently read puts the books in `recent`, a book's slug to when it was last read,
 * first, newest first, then the books never read in shelf order. Series puts the reader's books in a series first, in
 * their order, and leaves a catalogue shelf, whose books have no series, as it is.
 */
export function sortShelfBooks(
  shelves: readonly Shelf[],
  sort: LibrarySort,
  recent: ReadonlyMap<string, number>,
): readonly Shelf[] {
  if (sort === 'shelf') return shelves
  const compare = compareFor(sort, recent)
  return shelves.map((shelf) => ({ ...shelf, books: shelf.books.toSorted(compare) }))
}
