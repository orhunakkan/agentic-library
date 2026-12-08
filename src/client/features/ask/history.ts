import { readItem, writeItem } from '~/client/lib/storage-keys'
import type { Thread } from '~/shared/ask/thread'

/** Set once the reader turns the offer down or takes it, so this browser doesn't offer again. */
export const HISTORY_OFFER_KEY = 'ask-history-offer'

export const offerDismissed = (storage: Storage | null) => readItem(storage, HISTORY_OFFER_KEY) === 'dismissed'

export const dismissOffer = (storage: Storage | null) => writeItem(storage, HISTORY_OFFER_KEY, 'dismissed')

/**
 * Whether Ask offers to keep conversations in the account: to a signed-in reader whose setup says keeping is off,
 * once the open conversation has an answer, when keeping it has an obvious use, and until this browser was told no.
 */
export function offersHistory({
  signedIn,
  keep,
  thread,
  dismissed,
}: {
  signedIn: boolean
  /** Null until the setup has said. */
  keep: boolean | null
  thread: Thread
  dismissed: boolean
}): boolean {
  return signedIn && keep === false && !dismissed && thread.turns.some((t) => t.role === 'assistant')
}

/** A kept conversation's line under its title: the day it last changed and how many messages it has. */
export function threadMeta({ turns, updatedAt }: { turns: number; updatedAt: string }): string {
  const day = new Date(updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return `${day} · ${turns} ${turns === 1 ? 'message' : 'messages'}`
}
