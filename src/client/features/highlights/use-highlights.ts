import { useCallback } from 'react'
import { offlineHighlightDeps } from '~/client/features/offline/offline-marks'
import { useMarksCollection } from '~/client/features/offline/use-offline-marks'
import { getBookHighlights } from '~/server/account-functions'
import type { HighlightColor } from '~/shared/highlights/colors'
import type { HighlightStyle } from '~/shared/highlights/styles'
import { HighlightList, type NewHighlight } from './highlight-list'
import * as client from './highlights-client'
import { registerList } from './live-lists'

export type { HighlightItem, NewHighlight } from './highlight-list'

/**
 * The reader's highlights in `book`. Offline, for the account whose highlights are kept with the download (`offline`),
 * the list reads that snapshot and queues its changes to send later.
 */
export function useHighlights(
  book: string,
  options: { signedIn: boolean; embedded: boolean; offline?: { account: string } | null },
) {
  const {
    list,
    snapshot: { state, items, color, style },
  } = useMarksCollection(
    book,
    options,
    ({ account, initialState, say, translate }) => {
      const deps = account
        ? offlineHighlightDeps(book, account, say)
        : {
            load: (slug: string) => getBookHighlights({ data: { book: slug } }),
            create: client.createHighlight,
            update: client.updateHighlight,
            remove: client.deleteHighlight,
            toast: say,
          }
      return new HighlightList(book, deps, initialState, translate)
    },
    /** The player's "Highlight this sentence" adds to this list while it is shown, so the highlight paints at once. */
    (created) => registerList(book, created),
  )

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
