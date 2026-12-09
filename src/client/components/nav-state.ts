import { isPrivateBookSlug } from '~/shared/content/book-slug'
import { readerParams } from '~/shared/content/position'

export type Shell = 'reader' | 'home' | 'app'

export function shellFor(pathname: string): Shell {
  if (pathname.startsWith('/read/')) return 'reader'
  return pathname === '/' || pathname === '' ? 'home' : 'app'
}

export type MainItem =
  | 'library'
  | 'listen'
  | 'my-books'
  | 'articles'
  | 'feed'
  | 'highlights'
  | 'notes'
  | 'journal'
  | 'stats'
  | 'repos'

/** Whether `pathname` is the page at `path`, with or without a trailing slash. */
const isPage = (pathname: string, path: string) => pathname === path || pathname === `${path}/`

/** Whether `pathname` is the page at `path` or a page under it. */
const isWithin = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`)

const isLibraryIndex = (pathname: string) => isPage(pathname, '/library')

export function activeMainItem(pathname: string, filter: string | undefined): MainItem | null {
  if (isWithin(pathname, '/account/books')) return 'my-books'
  if (isPage(pathname, '/account/articles')) return 'articles'
  if (isPage(pathname, '/account/feed')) return 'feed'
  if (isPage(pathname, '/account/highlights')) return 'highlights'
  if (isWithin(pathname, '/account/notes')) return 'notes'
  if (isWithin(pathname, '/account/journal')) return 'journal'
  if (isPage(pathname, '/account/stats')) return 'stats'
  if (isWithin(pathname, '/account/repos')) return 'repos'
  if (isLibraryIndex(pathname)) {
    if (filter === 'audio') return 'listen'
    return filter ? null : 'library'
  }
  if (pathname.startsWith('/library/')) return 'library'
  return null
}

export function isCollectionActive(
  collection: { slug: string; href: string },
  pathname: string,
  filter: string | undefined,
): boolean {
  if (isLibraryIndex(pathname)) return filter === collection.slug
  return !collection.href.includes('?') && pathname === collection.href
}

/** A page of one of the reader's own books, which the head keeps out of link previews: its reader or its details. */
export const isPrivateBookPath = (pathname: string) =>
  isPrivateBookSlug(readerParams(pathname)?.book) || /^\/account\/books\/[0-9a-f-]{36}\/?$/.test(pathname)
