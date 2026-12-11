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

/** A catalogue audiobook's or chapter's length, such as "1 hr 15 min", "50 min" or "2 hr"; at least a minute. */
export function durationMessage(ms: number): MessageDescriptor {
  const totalMinutes = Math.max(1, Math.floor(ms / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return msg`${minutes} min`
  return minutes === 0 ? msg`${hours} hr` : msg`${hours} hr ${minutes} min`
}
