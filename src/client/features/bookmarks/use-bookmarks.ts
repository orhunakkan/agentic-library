import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { offlineBookmarkDeps } from '~/client/features/offline/offline-marks'
import { onPendingSent } from '~/client/features/offline/pending-changes'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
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

function initialListState({
  signedIn,
  embedded,
}: {
  signedIn: boolean
  embedded: boolean
}): 'off' | 'loading' | 'signed_out' {
  if (embedded) return 'off'
  return signedIn ? 'loading' : 'signed_out'
}

/**
 * The reader's page bookmarks in `book`. Offline, for the account whose bookmarks are kept with the download
 * (`offline`), the list reads that snapshot and queues its changes to send later.
 */
export function useBookmarks(
  book: string,
  {
    signedIn: online,
    embedded,
    offline = null,
  }: { signedIn: boolean; embedded: boolean; offline?: { account: string } | null },
) {
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  const { i18n } = useLingui()
  const i18nRef = useRef(i18n)
  i18nRef.current = i18n
  const account = offline?.account ?? null
  const signedIn = online || account !== null
  // biome-ignore lint/correctness/useExhaustiveDependencies: one list per book and offline account; signedIn and embedded only pick its first state, and the effect below follows their changes
  const list = useMemo(() => {
    const say = (text: string | MessageDescriptor) =>
      toastRef.current(typeof text === 'string' ? text : i18nRef.current._(text))
    const deps = account
      ? offlineBookmarkDeps(book, account, say)
      : {
          load: (slug: string) => getBookBookmarks({ data: { book: slug } }),
          create: client.createBookmark,
          remove: client.deleteBookmark,
          toast: say,
        }
    return new BookmarkList(book, deps, initialListState({ signedIn, embedded }), (message) =>
      i18nRef.current._(message),
    )
  }, [book, account])
  const { state, items } = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)

  useEffect(() => list.start({ signedIn, embedded }), [list, signedIn, embedded])

  const enabled = signedIn && !embedded
  useEffect(() => {
    if (!enabled) return
    const reload = () => void list.load()
    const stopOnReturn = reloadOnReturn(reload)
    const stopOnSent = onPendingSent(reload)
    return () => {
      stopOnReturn()
      stopOnSent()
    }
  }, [enabled, list])

  const toggle = useCallback((view: ReaderView) => void list.toggle(newBookmark(view)), [list])
  const remove = useCallback((key: string) => void list.remove(key), [list])
  const retry = useCallback(() => list.retry(), [list])
  const onPageOf = useCallback((href: string) => onPage(items, href), [items])

  return { state, items, onPage: onPageOf, toggle, remove, retry }
}

export type BookmarksApi = ReturnType<typeof useBookmarks>
