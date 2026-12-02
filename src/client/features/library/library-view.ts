import { queryOf } from '~/client/features/library/search-text'
import { isLibrarySort, type LibrarySort } from '~/client/features/library/sort'
import type { CollectionSummary, Shelf } from '~/shared/content/library'
import { ARTICLES_HREF, MY_BOOKS_HREF } from '~/shared/content/private-book'

/** The library page's query string: what's typed in the search box, the filter chip pressed, and the sort chosen. */
export interface LibrarySearch {
  q?: string
  filter?: string
  sort?: LibrarySort
}

/**
 * Keeps a search of at most `QUERY_MAX` characters, any filter but `all`, and a sort the menu offers but `shelf`; `all`
 * and `shelf` are the page's defaults.
 */
export function librarySearch(search: Record<string, unknown>): LibrarySearch {
  return {
    q: typeof search.q === 'string' ? queryOf(search.q) : undefined,
    filter: typeof search.filter === 'string' && search.filter !== 'all' ? search.filter : undefined,
    sort: isLibrarySort(search.sort) && search.sort !== 'shelf' ? search.sort : undefined,
  }
}

export interface FilterChip {
  value: string
  label: string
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
    { value: 'all', label: 'All' },
    ...collections.map((c) => ({ value: c.slug, label: c.title })),
    ...(myArticles ? [{ value: myArticles.slug, label: myArticles.title }] : []),
    ...(audiobooks > 0 ? [{ value: 'audio', label: 'Has audiobook' }] : []),
  ]
}

/** The counts beside the page's title, with audiobooks only when there are some. */
export function libraryStats(stats: { books: number; series: number; audiobooks: number }) {
  return [
    { label: 'Books', value: stats.books },
    { label: 'Series', value: stats.series },
    ...(stats.audiobooks > 0 ? [{ label: 'Audiobooks', value: stats.audiobooks }] : []),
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
