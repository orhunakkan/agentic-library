import { useEffect, useRef } from 'react'
import { useToast } from '~/client/components/Toast'
import { isEmbedded } from '~/client/lib/embed'
import { browserPendingSender } from './pending-sender'

/** The toast of the page's provider, which the page's one sender says refusals with. */
const say: { current: (text: string) => void } = { current: () => {} }

let app: ReturnType<typeof browserPendingSender> | null = null

/**
 * Sends the highlight and bookmark changes made offline once `username` (the account that made them) is online
 * again, and says in a toast which the server refused. Another account signed in forgets them.
 */
export function usePendingChanges(username: string | null): void {
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  useEffect(() => {
    if (isEmbedded()) return
    say.current = (text) => toastRef.current(text)
    app ??= browserPendingSender((text) => say.current(text))
    const sender = app
    void sender.signedIn(username)
    const onOnline = () => void sender.online()
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('online', onOnline)
      sender.stop()
    }
  }, [username])
}
