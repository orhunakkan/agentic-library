import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { IN_BOOK_HIT_LIMIT } from '~/shared/content/book-search'

/** The book page's query string: `tab=audio` opens the audiobook's chapters, and anything else the text's. */
export const bookTab = (search: Record<string, unknown>): { tab?: 'audio' } =>
  search.tab === 'audio' ? { tab: 'audio' } : {}

/** The heading over the in-book search's matches; a full page of them may not be all there are. */
export function hitCount(count: number): MessageDescriptor {
  if (count === IN_BOOK_HIT_LIMIT) {
    const limit = IN_BOOK_HIT_LIMIT
    return msg`In the text · ${limit}+ matches`
  }
  return msg`In the text · ${plural(count, { one: '# match', other: '# matches' })}`
}

/** Where a match is: a printed page number for a paged book, or the page of its chapter. */
export const hitPlace = (chapterTitle: string, page: number, paged: boolean): MessageDescriptor =>
  paged ? msg`${chapterTitle} · p. ${page}` : msg`${chapterTitle} · page ${page}`
