import { useCallback } from 'react'
import { offlineBookmarkDeps } from '~/client/features/offline/offline-marks'
import { useMarksCollection } from '~/client/features/offline/use-offline-marks'
import { getBookBookmarks } from '~/server/account-functions'
import { onPage } from '~/shared/bookmarks/bookmarks'
import { toStored } from '~/shared/content/position'
import { labelOf, positionOf, type ReaderView } from '~/shared/content/reader-view'
import { BookmarkList, type NewBookmark } from './bookmark-list'
import * as client from './bookmarks-client'

export type { BookmarkItem, BookmarksState } from './bookmark-list'

function newBookmark(view: ReaderView): NewBookmark {
  const position = positionOf(view)
  return {
    position,
    place: {
      chapterIndex: view.chapterIndex,
      chapterTitle: view.chapterTitle,
      ...toStored(position),
      pageHref: view.canonicalPath,
      label: labelOf(view),
      position: view.nav.progress.position - 1,
    },
  }
}

/**
 * The reader's page bookmarks in `book`. Offline, for the account whose bookmarks are kept with the download
 * (`offline`), the list reads that snapshot and queues its changes to send later.
 */
export function useBookmarks(
  book: string,
  options: { signedIn: boolean; embedded: boolean; offline?: { account: string } | null },
) {
  const {
    list,
    snapshot: { state, items },
  } = useMarksCollection(book, options, ({ account, initialState, say, translate }) => {
    const deps = account
      ? offlineBookmarkDeps(book, account, say)
      : {
          load: (slug: string) => getBookBookmarks({ data: { book: slug } }),
          create: client.createBookmark,
          remove: client.deleteBookmark,
          toast: say,
        }
    return new BookmarkList(book, deps, initialState, translate)
  })

  const toggle = useCallback((view: ReaderView) => void list.toggle(newBookmark(view)), [list])
  const remove = useCallback((key: string) => void list.remove(key), [list])
  const retry = useCallback(() => list.retry(), [list])
  const onPageOf = useCallback((href: string) => onPage(items, href), [items])

  return { state, items, onPage: onPageOf, toggle, remove, retry }
}

export type BookmarksApi = ReturnType<typeof useBookmarks>
