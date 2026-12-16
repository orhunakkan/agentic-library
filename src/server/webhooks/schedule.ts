import '@tanstack/react-start/server-only'
import { getDb, type Pool } from '../db.ts'
import { logError } from '../redact.ts'
import { requestContext } from '../request-context.ts'
import { BATCH_SIZE, deliverDue } from './deliver.ts'

/** How long after a change its webhooks are sent, so a burst of changes goes in one run. */
export const NUDGE_DELAY_MS = 5_000

/**
 * Whether a run is waiting to start in this process. Two processes: safe, as `deliverDue` leases each delivery in
 * Postgres, which decides who sends it. A restart loses the wait, and the `webhooks` task sends within a minute.
 */
let waiting = false

/**
 * Sends the webhooks that are due five seconds from now, in this process; calls before then share that one run. A run
 * may start while another waits on slow receivers, so those don't hold up the rest. Errors are logged, never thrown to
 * the caller.
 */
export function nudgeWebhooks(): void {
  if (waiting) return
  waiting = true
  /** Outside the request that asked, as the run sends other readers' webhooks too. */
  const timer = requestContext.exit(() =>
    setTimeout(() => {
      waiting = false
      deliverWebhooks(getDb()).catch((error: unknown) => logError('webhooks', error))
    }, NUDGE_DELAY_MS),
  )
  timer.unref?.()
}

/** Sends the webhooks that are due now, and nudges for the rest when there were more than one run takes. */
export async function deliverWebhooks(db: Pool): Promise<void> {
  if ((await deliverDue(db)) === BATCH_SIZE) nudgeWebhooks()
}
