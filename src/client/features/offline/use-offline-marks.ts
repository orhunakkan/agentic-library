import { useEffect, useMemo, useRef } from 'react'
import type { CollectionState, Entry } from '~/client/lib/optimistic-collection'
import { getBookBookmarks, getBookHighlights } from '~/server/account-functions'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { HighlightView } from '~/shared/highlights/group'
import { type MarksLoaders, marksToSave, saveMarksIfDownloaded } from './marks-store'

/** How long the lists must stay unchanged before the snapshot is written again. */
export const SAVE_AFTER_MS = 2000

/** Loads a book's two lists from the server, for the snapshot a download keeps. */
export const serverMarks: MarksLoaders = {
  highlights: (book) => getBookHighlights({ data: { book } }),
  bookmarks: (book) => getBookBookmarks({ data: { book } }),
}

interface List<T> {
  state: CollectionState
  items: readonly Entry<T>[]
}

/**
 * Keeps the book's highlights and bookmarks with its download, as `account`'s, so they show offline: once both lists
 * are ready with nothing on its way, and again two seconds after each change settles. Nothing is written for a book
 * not downloaded here, nor with no account (signed out, offline or embedded).
 */
export function useOfflineMarks(
  book: string,
  highlights: List<HighlightView>,
  bookmarks: List<BookmarkView>,
  account: string | null,
): void {
  const { state: highlightsState, items: highlightItems } = highlights
  const { state: bookmarksState, items: bookmarkItems } = bookmarks
  const marks = useMemo(
    () =>
      account
        ? marksToSave(
            { state: highlightsState, items: highlightItems },
            { state: bookmarksState, items: bookmarkItems },
          )
        : null,
    [account, highlightsState, highlightItems, bookmarksState, bookmarkItems],
  )
  /** The book and account last written, so the first snapshot of each is written at once. */
  const written = useRef<string | null>(null)

  useEffect(() => {
    if (!marks || !account) return
    const which = `${account}\n${book}`
    const timer = setTimeout(
      () => {
        written.current = which
        void saveMarksIfDownloaded({ account, book, ...marks }).catch(() => {})
      },
      written.current === which ? SAVE_AFTER_MS : 0,
    )
    return () => clearTimeout(timer)
  }, [book, account, marks])
}
