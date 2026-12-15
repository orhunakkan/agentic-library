import { clearPrivateRecapDismissals } from '~/client/features/ask/recap-offer'
import { clearPrivateThreads, clearUnsavedThreads } from '~/client/features/ask/thread-store'
import { stopSavingMarks } from '~/client/features/offline/marks-store'
import { clientSenders, pendingChanges } from '~/client/features/offline/pending-changes'
import { forgetAccountFiles } from '~/client/features/offline/store'
import { forgetPrivateEpisodes } from '~/client/features/player/position-store'
import { clearPrivatePositions, forgetReplacements } from '~/client/features/read-aloud/position-store'
import { clearPrivateReading } from '~/client/features/reader/continue-reading'
import { readingTime } from '~/client/features/reading-stats/reading-time'
import { ACCOUNT_KEY } from '~/client/features/sync/local'
import { type Outbox, syncOutbox } from '~/client/features/sync/outbox'
import { forgetPageLocale } from '~/client/lib/page-locale'
import { browserStorage, readItem } from '~/client/lib/storage-keys'

export const SIGN_OUT_WAIT_MS = 1500

/** The highlights and bookmarks changed offline, as signing out sends and then forgets them. */
export interface PendingForSignOut {
  send: () => Promise<unknown>
  forget: () => void
}

/** This browser's queue, sent as the account signed in here: the queue sends nothing as any other. */
const browserPending: PendingForSignOut = {
  send: async () => {
    const account = readItem(browserStorage(), ACCOUNT_KEY)
    if (account) await pendingChanges.drain(account, clientSenders)
  },
  forget: () => pendingChanges.forget(),
}

export function clearBrowserAccountData(storage: Storage | null): void {
  clearPrivateReading(storage)
  clearPrivateThreads(storage)
  /** Copies waiting for this account's save, which must never reach another account signed in here. */
  clearUnsavedThreads(storage)
  clearPrivateRecapDismissals(storage)
  clearPrivatePositions(storage)
  forgetReplacements(storage)
  forgetPrivateEpisodes(storage)
  forgetPageLocale(storage)
}

export async function beforeSignOut(
  storage: Storage | null,
  outbox: Pick<Outbox, 'flush' | 'enable'>,
  forgetDownloads: () => Promise<void> = forgetAccountFiles,
  countTime: () => void = () => readingTime.tick(),
  pending: PendingForSignOut = browserPending,
): Promise<void> {
  countTime()
  stopSavingMarks()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.all([outbox.flush({ keepalive: true }).catch(() => {}), pending.send().catch(() => {})]),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SIGN_OUT_WAIT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
  clearBrowserAccountData(storage)
  await forgetDownloads().catch(() => {})
  pending.forget()
  outbox.enable(null)
}

export function signOutSubmit(event: { preventDefault: () => void; currentTarget: HTMLFormElement }): void {
  event.preventDefault()
  const form = event.currentTarget
  void beforeSignOut(browserStorage(), syncOutbox).finally(() => form.submit())
}
