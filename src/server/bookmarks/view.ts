import '@tanstack/react-start/server-only'
import { type BookmarkPlace, type BookmarkView, inReadingOrder, resolveBookmark } from '~/shared/bookmarks/bookmarks'
import type { BookPage } from '~/shared/highlights/page-text'
import type { BookmarkRow } from './store.ts'

/** A bookmark's place on `page`, the book's page at index `position` in reading order. */
export function bookmarkPlace(page: BookPage, position: number): BookmarkPlace {
  return {
    chapterIndex: page.chapterIndex,
    chapterTitle: page.chapterTitle,
    chapter: page.chapterSlug,
    page: page.page,
    pageHref: page.href,
    label: page.label,
    position,
  }
}

export function toBookmarkView(row: BookmarkRow, pages: readonly BookPage[]): BookmarkView {
  const found = resolveBookmark(row, pages)
  const page = found.status === 'missing' ? undefined : pages[found.pageIndex]
  return {
    id: row.id,
    status: page && found.status !== 'missing' ? found.status : 'missing',
    opening: row.exact.replace(/\s+/g, ' ').trim(),
    place: page && found.status !== 'missing' ? bookmarkPlace(page, found.pageIndex) : null,
    createdAt: row.createdAt.toISOString(),
  }
}

export function toBookmarkViews(rows: readonly BookmarkRow[], pages: readonly BookPage[]): BookmarkView[] {
  return inReadingOrder(rows.map((row) => toBookmarkView(row, pages)))
}
