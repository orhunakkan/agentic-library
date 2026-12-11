import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { placeFor, type RecentReading } from '~/client/features/reader/continue-reading'
import { readerParams } from '~/shared/content/position'

/**
 * What the expanded player's read button says for an episode's page: "Read this chapter" for a page in another book,
 * such as a paired ebook's chapter, and "Go to page" for a page of the audiobook's own book.
 */
export function readLabel(pageHref: string, bookSlug: string): MessageDescriptor {
  const book = readerParams(pageHref)?.book
  return book !== undefined && book !== bookSlug ? msg`Read this chapter` : msg`Go to page`
}

/**
 * Where the read button goes for an episode's page: the reader's saved place in that book when it is inside the same
 * chapter, or else the page itself.
 */
export function readHref(pageHref: string, savedPlace: (slug: string) => RecentReading | null = placeFor): string {
  const page = readerParams(pageHref)
  const saved = page ? savedPlace(page.book)?.href : undefined
  const place = saved === undefined ? null : readerParams(saved)
  return saved !== undefined && place?.book === page?.book && place?.part === page?.part ? saved : pageHref
}
