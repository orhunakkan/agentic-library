import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { useRouteContext } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
import { getAudioBookmarks } from '~/server/account-functions'
import { AudioBookmarkRegistry, type NewAudioBookmark } from './audio-bookmark-list'
import * as client from './audio-bookmarks-client'

export type { AudioBookmarkItem } from './audio-bookmark-list'

let toastNow: (message: MessageDescriptor) => void = () => {}

const registry = new AudioBookmarkRegistry({
  load: (slug) => getAudioBookmarks({ data: { book: slug } }),
  create: client.createAudioBookmark,
  update: (id, { note }) => client.setAudioBookmarkNote(id, note),
  remove: client.deleteAudioBookmark,
  toast: (message) => toastNow(message),
})

export function useSignedIn(): boolean {
  return useRouteContext({ from: '__root__', select: (context) => context.viewer !== null })
}

export function useAudioBookmarks(book: string) {
  const toast = useToast()
  const { i18n } = useLingui()
  const signedIn = useSignedIn()
  const toastRef = useRef(toast)
  toastRef.current = toast
  useEffect(() => {
    toastNow = (message) => toastRef.current(i18n._(message))
  })
  const list = registry.listFor(book, signedIn)
  const snapshot = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)

  useEffect(() => registry.sync(book, signedIn), [book, signedIn])

  useEffect(() => {
    if (signedIn) return reloadOnReturn(() => void list.load())
  }, [signedIn, list])

  const add = useCallback((input: NewAudioBookmark) => void list.bookmark(input), [list])
  const remove = useCallback((key: string) => void list.remove(key), [list])
  const setNote = useCallback((key: string, note: string) => list.saveNote(key, note), [list])
  const retry = useCallback(() => list.retry(), [list])

  return { book, state: snapshot.state, items: snapshot.items, add, remove, setNote, retry }
}

export type AudioBookmarksApi = ReturnType<typeof useAudioBookmarks>
