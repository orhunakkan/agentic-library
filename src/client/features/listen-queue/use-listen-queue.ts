import { useRouteContext } from '@tanstack/react-router'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
import { changeQueue } from './queue-client'
import { ListenQueueStore } from './queue-store'

let toastNow: (text: string) => void = () => {}

/**
 * The tab's one listening queue. It loads through a dynamic import, so the many component trees that reach the player
 * don't each need `getListenQueue` in their mock of the account functions: without it the queue is unavailable.
 */
export const listenQueue = new ListenQueueStore({
  load: async () => (await import('~/server/account-functions')).getListenQueue(),
  change: changeQueue,
  toast: (text) => toastNow(text),
})

/** The reader's queue, loaded once they are signed in and read again when they come back to the tab. */
export function useListenQueue() {
  const toast = useToast()
  const signedIn = useRouteContext({ from: '__root__', select: (context) => context.viewer !== null })
  const toastRef = useRef(toast)
  toastRef.current = toast
  useEffect(() => {
    toastNow = (text) => toastRef.current(text)
  })
  const snapshot = useSyncExternalStore(listenQueue.subscribe, listenQueue.getSnapshot, listenQueue.getSnapshot)

  useEffect(() => void listenQueue.start(signedIn), [signedIn])

  useEffect(() => {
    if (signedIn) return reloadOnReturn(() => void listenQueue.load())
  }, [signedIn])

  return { ...snapshot, signedIn, store: listenQueue }
}
