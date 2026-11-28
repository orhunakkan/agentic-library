import { IN_BOOK_HIT_LIMIT } from '~/shared/content/book-search'

/** The book page's query string: `tab=audio` opens the audiobook's chapters, and anything else the text's. */
export const bookTab = (search: Record<string, unknown>): { tab?: 'audio' } =>
  search.tab === 'audio' ? { tab: 'audio' } : {}

/** The heading over the in-book search's matches; a full page of them may not be all there are. */
export function hitCountText(count: number): string {
  const shown = count === IN_BOOK_HIT_LIMIT ? `${IN_BOOK_HIT_LIMIT}+` : String(count)
  return `In the text · ${shown} ${count === 1 ? 'match' : 'matches'}`
}

/** Where a match is: a printed page number for a paged book, or the page of its chapter. */
export const hitPlace = (chapterTitle: string, page: number, paged: boolean) =>
  `${chapterTitle} · ${paged ? `p. ${page}` : `page ${page}`}`
