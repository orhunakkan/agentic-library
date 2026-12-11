import { useLingui } from '@lingui/react'
import { useEffect, useRef } from 'react'
import { useToast } from '~/client/components/Toast'
import { isEmbedded } from '~/client/lib/embed'
import type { Refusal } from './pending-changes'
import { browserPendingSender, refusalText } from './pending-sender'

/** The toast of the page's provider, which the page's one sender says refusals with, in the page's language. */
const say: { current: (refused: readonly Refusal[]) => void } = { current: () => {} }

let app: ReturnType<typeof browserPendingSender> | null = null

/**
 * Sends the highlight and bookmark changes made offline once `username` (the account that made them) is online
 * again, and says in a toast which the server refused. Another account signed in forgets them.
 */
export function usePendingChanges(username: string | null): void {
  const toast = useToast()
  const { i18n } = useLingui()
  const latest = useRef({ toast, i18n })
  latest.current = { toast, i18n }
  useEffect(() => {
    if (isEmbedded()) return
    say.current = (refused) => {
      const { toast: show, i18n: page } = latest.current
      show(
        refusalText(refused, page.locale)
          .map((sentence) => page._(sentence))
          .join(' '),
      )
    }
    app ??= browserPendingSender((refused) => say.current(refused))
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
