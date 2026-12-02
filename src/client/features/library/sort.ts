import type { Shelf, ShelfBook } from '~/shared/content/library'
import { naturalOrder } from '~/shared/lib/natural-order'

/** The orders the library's Sort menu offers for the books inside each shelf. Shelf order is the default. */
export const LIBRARY_SORTS = ['shelf', 'recent', 'title', 'author'] as const

export type LibrarySort = (typeof LIBRARY_SORTS)[number]

export const SORT_LABELS: Record<LibrarySort, string> = {
  shelf: 'Shelf order',
  recent: 'Recently read',
  title: 'Title',
  author: 'Author',
}

export function isLibrarySort(value: unknown): value is LibrarySort {
  return LIBRARY_SORTS.some((sort) => sort === value)
}

const byTitle = (a: ShelfBook, b: ShelfBook) => naturalOrder.compare(a.title, b.title)
const byAuthor = (a: ShelfBook, b: ShelfBook) => naturalOrder.compare(a.author, b.author) || byTitle(a, b)

function compareFor(sort: Exclude<LibrarySort, 'shelf'>, recent: ReadonlyMap<string, number>) {
  if (sort === 'title') return byTitle
  if (sort === 'author') return byAuthor
  return (a: ShelfBook, b: ShelfBook) => (recent.get(b.slug) ?? -1) - (recent.get(a.slug) ?? -1)
}

/**
 * Sorts the books inside each shelf and keeps the shelves in their order. Title and author sort by the name as written,
 * with ties left in shelf order. Recently read puts the books in `recent`, a book's slug to when it was last read,
 * first, newest first, then the books never read in shelf order.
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
