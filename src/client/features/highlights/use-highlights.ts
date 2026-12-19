import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { offlineHighlightDeps } from '~/client/features/offline/offline-marks'
import { onPendingSent } from '~/client/features/offline/pending-changes'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
import { getBookHighlights } from '~/server/account-functions'
import type { HighlightColor } from '~/shared/highlights/colors'
import type { HighlightStyle } from '~/shared/highlights/styles'
import { HighlightList, type NewHighlight } from './highlight-list'
import * as client from './highlights-client'
import { registerList } from './live-lists'

export type { HighlightItem, NewHighlight } from './highlight-list'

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
 * The reader's highlights in `book`. Offline, for the account whose highlights are kept with the download (`offline`),
 * the list reads that snapshot and queues its changes to send later.
 */
export function useHighlights(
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
      ? offlineHighlightDeps(book, account, say)
      : {
          load: (slug: string) => getBookHighlights({ data: { book: slug } }),
          create: client.createHighlight,
          update: client.updateHighlight,
          remove: client.deleteHighlight,
          toast: say,
        }
    return new HighlightList(book, deps, initialListState({ signedIn, embedded }), (message) =>
      i18nRef.current._(message),
    )
  }, [book, account])
  const { state, items, color, style } = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)

  useEffect(() => list.start({ signedIn, embedded }), [list, signedIn, embedded])

  const enabled = signedIn && !embedded
  useEffect(() => {
    if (!enabled) return
    const reload = () => void list.load()
    const stopOnReturn = reloadOnReturn(reload)
    const stopOnSent = onPendingSent(reload)
    /** The player's "Highlight this sentence" adds to this list while it is shown, so the highlight paints at once. */
    const unregister = registerList(book, list)
    return () => {
      stopOnReturn()
      stopOnSent()
      unregister()
    }
  }, [enabled, book, list])

  const create = useCallback((input: NewHighlight) => list.create(input), [list])
  const recolor = useCallback((key: string, next: HighlightColor) => list.recolor(key, next), [list])
  const restyle = useCallback((key: string, next: HighlightStyle) => list.restyle(key, next), [list])
  const saveNote = useCallback((key: string, note: string) => list.saveNote(key, note), [list])
  const saveTags = useCallback((key: string, tags: string[]) => list.saveTags(key, tags), [list])
  const remove = useCallback((key: string) => list.remove(key), [list])
  const retry = useCallback(() => list.retry(), [list])

  return { state, items, color, style, create, recolor, restyle, saveNote, saveTags, remove, retry }
}

export type HighlightsApi = ReturnType<typeof useHighlights>
