import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { readItem, removeKeys, writeItem } from '~/client/lib/storage-keys'
import { hasPrivateSlugPrefix } from '~/shared/content/book-slug'
import { pageOf } from '~/shared/content/position'
import { positionOf, type ReaderView } from '~/shared/content/reader-view'

/** How long a reader has to be away from a book before the reader offers a recap of it. */
export const RECAP_AFTER_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000
const OFFERS_KEY = 'recap-offers'
const DISMISSED_PREFIX = 'recap-dismissed:'
/** Below this page, with no chapter behind them, a reader has read too little to recap. */
const ENOUGH_PAGES = 10

/**
 * When the book was last read before this visit: the later of this device's last read and the account's place. An
 * account place at or after `openedAt` was sent by this visit and doesn't count. Null when neither says it was read.
 */
export function lastReadAt({
  localBefore,
  accountAt,
  openedAt,
}: {
  localBefore: number
  accountAt: number | null
  openedAt: number
}): number | null {
  const account = accountAt !== null && accountAt < openedAt ? accountAt : 0
  const latest = Math.max(localBefore, account)
  return latest > 0 ? latest : null
}

export function recapDue({
  lastRead,
  now,
  readEnough,
  enabled,
  dismissedFor,
}: {
  lastRead: number | null
  now: number
  readEnough: boolean
  enabled: boolean
  /** The last read the reader dismissed an offer for, so a dismissal lasts until the next break. */
  dismissedFor: number | null
}): boolean {
  if (lastRead === null || !readEnough || !enabled || dismissedFor === lastRead) return false
  return now - lastRead >= RECAP_AFTER_DAYS * DAY_MS
}

/** Past the first chapter, or at least ten pages in, so a paged book without chapters has something to recap too. */
export function readEnough(view: ReaderView): boolean {
  return view.chapterIndex > 0 || pageOf(positionOf(view)) >= ENOUGH_PAGES
}

/** The recap offer's question, naming how long ago the book was last read: a whole sentence for each length of break. */
export function recapOfferText(lastRead: number, now: number): MessageDescriptor {
  const days = Math.floor((now - lastRead) / DAY_MS)
  if (days < 14) return msg`You last read this a week ago. Want a recap of the story so far?`
  if (days > 31) return msg`You last read this over a month ago. Want a recap of the story so far?`
  return msg`${plural(days, {
    one: 'You last read this # day ago. Want a recap of the story so far?',
    other: 'You last read this # days ago. Want a recap of the story so far?',
  })}`
}

export function recapOffersOn(storage: Storage | null): boolean {
  return readItem(storage, OFFERS_KEY) !== 'off'
}

export function setRecapOffers(storage: Storage | null, on: boolean): void {
  writeItem(storage, OFFERS_KEY, on ? 'on' : 'off')
}

export function dismissedRecap(storage: Storage | null, bookSlug: string): number | null {
  const stored = Number(readItem(storage, DISMISSED_PREFIX + bookSlug) ?? Number.NaN)
  return Number.isFinite(stored) ? stored : null
}

export function dismissRecap(storage: Storage | null, bookSlug: string, lastRead: number): void {
  writeItem(storage, DISMISSED_PREFIX + bookSlug, String(lastRead))
}

/** Forgets the dismissals for the account's own books, as signing out forgets their Ask threads. */
export function clearPrivateRecapDismissals(storage: Storage | null): void {
  removeKeys(
    storage,
    (key) => key.startsWith(DISMISSED_PREFIX) && hasPrivateSlugPrefix(key.slice(DISMISSED_PREFIX.length)),
  )
}
