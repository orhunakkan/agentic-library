import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { defaultStringifySearch } from '@tanstack/react-router'
import { queryOf } from '~/client/features/library/search-text'
import { isLibrarySort, type LibrarySort } from '~/client/features/library/sort'
import { NO_STATUS, STATUS_NAMES } from '~/client/features/reading-status/status-text'
import type { CollectionSummary, Shelf } from '~/shared/content/library'
import { ARTICLES_HREF, MY_BOOKS_HREF } from '~/shared/content/private-book'
import { isInt, isOneOf, isString } from '~/shared/lib/json-shape'
import { BULK_ERRORS, BULK_INTENTS, type BulkError, type BulkIntent, MAX_BULK_BOOKS } from '~/shared/library/bulk'
import { READING_STATUSES } from '~/shared/reading-status/status'
import { isUuid } from '~/shared/uuid'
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
  /** Select mode, as the number the address has: `true` would turn `select=1` into `select=true`. */
  select?: 1
  /**
   * The bulk action that was done, how many books it changed, how many of those it deleted for good, how many it left as
   * they were and kept, and its shelf or status.
   */
  done?: BulkIntent
  count?: number
  deleted?: number
  skipped?: number
  kept?: number
  shelf?: string
  set?: LibraryStatusFilter
  /** Why one was refused, and for the download limit, when it lets more through. */
  error?: BulkError | 'unavailable'
  retry?: string
}

const LIBRARY_ERRORS = [...BULK_ERRORS, 'unavailable'] as const

/** A count a bulk action gives: a whole number the router parsed, or its digits. */
function countOf(value: unknown): number | undefined {
  const count = typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : value
  return isInt(count, 0, MAX_BULK_BOOKS) ? count : undefined
}

/** A time exactly as `toISOString` writes it. */
const isIsoTime = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value

/**
 * Keeps a search of at most `QUERY_MAX` characters, any filter but `all`, a sort the menu offers but `shelf`, and a
 * status the menu offers; `all`, `shelf` and any status are the page's defaults. Select mode and what a bulk action came
 * to are kept only as the server writes them.
 */
export function librarySearch(search: Record<string, unknown>): LibrarySearch {
  return {
    q: typeof search.q === 'string' ? queryOf(search.q) : undefined,
    filter: typeof search.filter === 'string' && search.filter !== 'all' ? search.filter : undefined,
    sort: isLibrarySort(search.sort) && search.sort !== 'shelf' ? search.sort : undefined,
    status: isOneOf(search.status, LIBRARY_STATUS_FILTERS) ? search.status : undefined,
    select: search.select === 1 || search.select === '1' ? 1 : undefined,
    done: isOneOf(search.done, BULK_INTENTS) ? search.done : undefined,
    count: countOf(search.count),
    deleted: countOf(search.deleted),
    skipped: countOf(search.skipped),
    kept: countOf(search.kept),
    shelf: isString(search.shelf) && isUuid(search.shelf) ? search.shelf : undefined,
    set: isOneOf(search.set, LIBRARY_STATUS_FILTERS) ? search.set : undefined,
    error: isOneOf(search.error, LIBRARY_ERRORS) ? search.error : undefined,
    retry: isIsoTime(search.retry) ? search.retry : undefined,
  }
}

/** The search without what the last bulk action came to, which no longer holds once the reader does something else. */
export function withoutOutcome({
  done: _done,
  count: _count,
  deleted: _deleted,
  skipped: _skipped,
  kept: _kept,
  shelf: _shelf,
  set: _set,
  error: _error,
  retry: _retry,
  ...search
}: LibrarySearch): LibrarySearch {
  return search
}

/** The select mode form's `back` field: the search the server sends the reader back to. */
export const bulkBackField = ({ q, filter, sort, status }: LibrarySearch): string =>
  defaultStringifySearch({ q, filter, sort, status })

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
    { key: 'series', label: msg({ message: 'Series', context: 'a count of several series' }), value: stats.series },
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
