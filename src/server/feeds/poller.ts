import '@tanstack/react-start/server-only'
import { isDatabaseConfigured } from '../db.ts'
import { logError } from '../redact.ts'
import { requestContext } from '../request-context.ts'
import { pollAllDue } from './poll.ts'

/** How often the poller looks for due feeds. */
export const POLL_EVERY_MS = 2 * 60 * 1000

/**
 * Where the running poller's timer is kept: on `globalThis`, so the dev server, which loads this module again after
 * each change, finds the poller already running instead of starting a second.
 */
const HOLDER = Symbol.for('folio.feed-poller')
const holder = globalThis as { [HOLDER]?: NodeJS.Timeout }

/**
 * Starts checking due feeds every 2 minutes, in this process, once: the first request after a start calls it. The
 * timer doesn't keep the process alive, a tick is skipped while the last poll still runs, and a failed poll is logged.
 * Answers whether it started; without a database there is nothing to poll.
 */
export function startFeedPoller(poll: () => Promise<unknown> = pollAllDue): boolean {
  if (holder[HOLDER] || !isDatabaseConfigured()) return false
  let running = false
  /**
   * Outside any request: the first request a process serves starts the poller, and a timer made inside its context
   * would carry that request's id and path into every poll's log lines and error reports.
   */
  const timer = requestContext.exit(() =>
    setInterval(() => {
      if (running) return
      running = true
      poll()
        .catch((error) => logError('feed poller', error))
        .finally(() => {
          running = false
        })
    }, POLL_EVERY_MS),
  )
  timer.unref()
  holder[HOLDER] = timer
  return true
}
