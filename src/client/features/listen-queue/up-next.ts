import { readItem, writeItem } from '~/client/lib/storage-keys'
import type { ListenQueueStore } from './queue-store'

/** Where this device keeps whether read aloud plays the next book queued when one ends. */
export const AUTOPLAY_KEY = 'listen-queue-autoplay'

/** Whether read aloud plays on into the next book queued: on unless the reader turned it off on this device. */
export const autoplayOn = (storage: Storage | null): boolean => readItem(storage, AUTOPLAY_KEY) !== 'off'

export function setAutoplay(storage: Storage | null, on: boolean): void {
  writeItem(storage, AUTOPLAY_KEY, on ? 'on' : 'off')
}

/**
 * What read aloud plays when the book `ended` ends: the first other book queued, taken off the queue, or null for none
 * or autoplay off.
 */
export async function upNextFrom(
  queue: Pick<ListenQueueStore, 'takeNext'>,
  storage: Storage | null,
  ended: string,
): Promise<{ book: string; title: string } | null> {
  if (!autoplayOn(storage)) return null
  const next = await queue.takeNext(ended)
  return next && { book: next.book, title: next.title }
}

/** A book read aloud starts that is in the queue leaves it, so the queue stays "what's next". */
export function startedByHand(queue: Pick<ListenQueueStore, 'has' | 'remove'>, book: string | null): void {
  if (book !== null && queue.has(book)) void queue.remove(book, { quiet: true })
}
