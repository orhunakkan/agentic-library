import '@tanstack/react-start/server-only'
import { getDb } from '../db.ts'
import { logError } from '../redact.ts'
import { pushPending } from './push.ts'
import { readwiseStatus } from './sync.ts'

/** How long after a highlight is saved Folio sends it to Readwise, so a burst of edits goes in one push. */
export const PUSH_DELAY_MS = 15_000

/**
 * The readers with a push waiting to start. A restart loses them; the watermark keeps what they would have sent.
 * Two processes: safe, as a push holds a lease in Postgres. A reader whose saves reach both processes gets a push from
 * each, one after the other, and the second sends only what is still pending.
 */
const waiting = new Set<number>()
/**
 * The readers who wrote again while their push waited: that write may not have settled by the push, so one more runs.
 * Two processes: safe, as `waiting` says.
 */
const wroteAgain = new Set<number>()

/**
 * Pushes the reader's pending highlights to Readwise 15 seconds from now, in this process. Calls for the same reader
 * before then share that one push, and if any came, one more push follows it: a change has to settle for 10 seconds
 * before it's sent, so one made in the push's last 10 seconds would otherwise wait for the next trigger. When another
 * push held the lease, it tries again later too. Errors are logged, never thrown to the caller.
 */
export function scheduleReadwisePush(userId: number): void {
  if (waiting.has(userId)) {
    wroteAgain.add(userId)
    return
  }
  waiting.add(userId)
  const timer = setTimeout(() => {
    waiting.delete(userId)
    const again = wroteAgain.delete(userId)
    pushPending(getDb(), userId)
      .then((result) => {
        if (again || result.outcome === 'running') scheduleReadwisePush(userId)
      })
      .catch((error: unknown) => logError('readwise push', error))
  }, PUSH_DELAY_MS)
  timer.unref?.()
}

/**
 * Schedules a push when the reader has a Readwise token and highlights waiting to go, which catches up after a
 * restart or an outage. A refused token waits for a new one. Errors are logged, never thrown to the caller.
 */
export function catchUpReadwise(userId: number): void {
  readwiseStatus(getDb(), userId)
    .then((status) => {
      if (status && status.waiting > 0 && !status.paused) scheduleReadwisePush(userId)
    })
    .catch((error: unknown) => logError('readwise catch-up', error))
}
