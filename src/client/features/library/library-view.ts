import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { defaultStringifySearch } from '@tanstack/react-router'
import { queryOf } from '~/client/features/library/search-text'
import { isLibrarySort, type LibrarySort } from '~/client/features/library/sort'
import { NO_STATUS, STATUS_NAMES } from '~/client/features/reading-status/status-text'
import type { CollectionSummary, Shelf } from '~/shared/content/library'
import { ARTICLES_HREF, MY_BOOKS_HREF } from '~/shared/content/private-book'
import { isOneOf } from '~/shared/lib/json-shape'
import { READING_STATUSES } from '~/shared/reading-status/status'
import { ownShelfText } from './own-shelves'

/** What the library's Status menu filters by: a reading status, or `none` for the books with no status. */
export const LIBRARY_STATUS_FILTERS = [...READING_STATUSES, 'none'] as const

export type LibraryStatusFilter = (typeof LIBRARY_STATUS_FILTERS)[number]

export const LIBRARY_STATUS_LABELS: Record<LibraryStatusFilter, MessageDescriptor> = {
  ...STATUS_NAMES,
  none: NO_STATUS,
}

/** The status menu's choice for any status, which keeps no `status` in the address. */
export const ANY_STATUS_LABEL = msg`Any status`

/**
 * The library page's query string: what's typed in the search box, the filter chip pressed, the sort chosen, and the
 * reading status picked.
 */
export interface LibrarySearch {
  q?: string
  filter?: string
  sort?: LibrarySort
  status?: LibraryStatusFilter
}

/**
 * Keeps a search of at most `QUERY_MAX` characters, any filter but `all`, a sort the menu offers but `shelf`, and a
 * status the menu offers; `all`, `shelf` and any status are the page's defaults.
 */
export function librarySearch(search: Record<string, unknown>): LibrarySearch {
  return {
    q: typeof search.q === 'string' ? queryOf(search.q) : undefined,
    filter: typeof search.filter === 'string' && search.filter !== 'all' ? search.filter : undefined,
    sort: isLibrarySort(search.sort) && search.sort !== 'shelf' ? search.sort : undefined,
    status: isOneOf(search.status, LIBRARY_STATUS_FILTERS) ? search.status : undefined,
  }
}

/**
 * The library searched for a series' name and sorted by series, which lists the reader's books in it in order. The
 * router's own serialiser quotes a name such as "1984" that its parser would otherwise read as a number.
 */
export const seriesHref = (name: string): string =>
  `/library${defaultStringifySearch({ q: name, sort: 'series' satisfies LibrarySort })}`

export interface FilterChip {
  value: string
  /** Folio's own words for a chip, or a name that is data, such as a collection's or a shelf's, as it is. */
  label: MessageDescriptor | string
  /** A smart shelf's chip, marked with an icon. */
  smart?: boolean
}

/** The filter chips above the shelves: All, each collection, the reader's Articles, and audiobooks when any exist. */
export function libraryChips({
  collections,
  myArticles,
  audiobooks,
}: {
  collections: readonly Pick<CollectionSummary, 'slug' | 'title'>[]
  myArticles: Pick<Shelf, 'slug' | 'title'> | null
  audiobooks: number
}): FilterChip[] {
  return [
    { value: 'all', label: msg`All` },
    ...collections.map((c) => ({ value: c.slug, label: c.title })),
    ...(myArticles
      ? [{ value: myArticles.slug, label: ownShelfText(myArticles.slug)?.title ?? myArticles.title }]
      : []),
    ...(audiobooks > 0 ? [{ value: 'audio', label: msg`Has audiobook` }] : []),
  ]
}

/** The counts beside the page's title, with audiobooks only when there are some. */
export function libraryStats(stats: { books: number; series: number; audiobooks: number }) {
  return [
    { key: 'books', label: msg`Books`, value: stats.books },
    { key: 'series', label: msg`Series`, value: stats.series },
    ...(stats.audiobooks > 0 ? [{ key: 'audiobooks', label: msg`Audiobooks`, value: stats.audiobooks }] : []),
  ]
}

/** Where the reader's own shelves link, My books and Articles; undefined for every other shelf. */
export function privateShelfHref(
  slug: string,
  own: { myShelf: Pick<Shelf, 'slug'> | null; myArticles: Pick<Shelf, 'slug'> | null },
): string | undefined {
  if (slug === own.myShelf?.slug) return MY_BOOKS_HREF
  if (slug === own.myArticles?.slug) return ARTICLES_HREF
  return undefined
}
