import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { type CollectionState, type Entry, initialListState, reloadOnReturn } from '~/client/lib/optimistic-collection'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { HighlightView } from '~/shared/highlights/group'
import { marksToSave, saveMarksIfDownloaded } from './marks-store'
import { onPendingSent } from './pending-changes'

/** How long the lists must stay unchanged before the snapshot is written again. */
export const SAVE_AFTER_MS = 2000

interface List<T> {
  state: CollectionState
  items: readonly Entry<T>[]
}

interface MarksCollection {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => unknown
  start: (options: { signedIn: boolean; embedded?: boolean }) => void
  load: () => Promise<void>
}

export interface MarksCollectionContext {
  account: string | null
  initialState: 'off' | 'loading' | 'signed_out'
  say: (text: string | MessageDescriptor) => void
  translate: (message: MessageDescriptor) => string
}

/**
 * Shared React hook for book-scoped optimistic mark collections (`useBookmarks`, `useHighlights`): creates one list
 * per `(book, account)`, subscribes to its snapshot, starts it on auth/embed changes, and reloads on tab return or
 * when queued offline changes are sent.
 */
export function useMarksCollection<L extends MarksCollection>(
  book: string,
  {
    signedIn: online,
    embedded,
    offline = null,
  }: { signedIn: boolean; embedded: boolean; offline?: { account: string } | null },
  create: (context: MarksCollectionContext) => L,
  onEnabled?: (list: L) => (() => void) | undefined,
): { list: L; snapshot: ReturnType<L['getSnapshot']> } {
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  const { i18n } = useLingui()
  const i18nRef = useRef(i18n)
  i18nRef.current = i18n
  const createRef = useRef(create)
  createRef.current = create
  const onEnabledRef = useRef(onEnabled)
  onEnabledRef.current = onEnabled
  const account = offline?.account ?? null
  const signedIn = online || account !== null
  // biome-ignore lint/correctness/useExhaustiveDependencies: one list per book and offline account; signedIn and embedded only pick its first state, and the effect below follows their changes
  const list = useMemo(() => {
    const say = (text: string | MessageDescriptor) =>
      toastRef.current(typeof text === 'string' ? text : i18nRef.current._(text))
    const translate = (message: MessageDescriptor) => i18nRef.current._(message)
    return createRef.current({ account, initialState: initialListState({ signedIn, embedded }), say, translate })
  }, [book, account])
  const getSnapshot = list.getSnapshot as () => ReturnType<L['getSnapshot']>
  const snapshot = useSyncExternalStore(list.subscribe, getSnapshot, getSnapshot)

  useEffect(() => list.start({ signedIn, embedded }), [list, signedIn, embedded])

  const enabled = signedIn && !embedded
  useEffect(() => {
    if (!enabled) return
    const reload = () => void list.load()
    const stopOnReturn = reloadOnReturn(reload)
    const stopOnSent = onPendingSent(reload)
    const cleanup = onEnabledRef.current?.(list)
    return () => {
      stopOnReturn()
      stopOnSent()
      cleanup?.()
    }
  }, [enabled, list])

  return { list, snapshot }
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
