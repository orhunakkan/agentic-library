import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { readItem, writeItem } from '~/client/lib/storage-keys'
import type { Thread } from '~/shared/ask/thread'
import { intlLocale } from '~/shared/i18n/intl-locale'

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

/**
 * A kept conversation's line under its title: the day it last changed, written as `locale` writes a date, and how many
 * messages it has.
 */
export function threadMeta(
  { turns, updatedAt }: { turns: number; updatedAt: string },
  locale: string,
): MessageDescriptor {
  const day = new Date(updatedAt).toLocaleDateString(intlLocale(locale), { day: 'numeric', month: 'short' })
  return msg`${day} · ${plural(turns, { one: '# message', other: '# messages' })}`
}
