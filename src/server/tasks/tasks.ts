import '@tanstack/react-start/server-only'
import { sweepAccessTokens } from '../access-tokens/store.ts'
import { fetchOptions } from '../articles/actions.ts'
import { sweepAuditEvents } from '../audit.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { sweepEmailTokens } from '../email/store.ts'
import { pollDueFeeds } from '../feeds/poll.ts'
import { sweepHandoffs } from '../handoffs.ts'
import { sweepAttempts } from '../login-attempts.ts'
import { sweepAllMailItems } from '../mail-in/receive.ts'
import { watchTasks } from '../metrics.ts'
import { sweepStates } from '../oidc/store.ts'
import { sweepOpdsKeys } from '../opds/keys.ts'
import { sweepPaceEvents } from '../pace.ts'
import { sweepChallenges } from '../passkeys/store.ts'
import { logError } from '../redact.ts'
import { sweepSessions } from '../sessions.ts'
import { sweepSignupTokens } from '../signup/store.ts'
import { sweepSpeechUsage } from '../speech/store.ts'
import { startScheduler, type Task } from './scheduler.ts'
import { taskRuns } from './store.ts'

export const SWEEP_EVERY_MS = 60 * 60 * 1000

/** How often the due feeds are checked. */
export const POLL_EVERY_MS = 2 * 60 * 1000

/**
 * What the sweeps delete once it has expired or outlived the privacy page's retention, by what the System page and a
 * failure call it.
 */
const SWEEPS: Record<string, (db: Db) => Promise<unknown>> = {
  'sign-in attempts': sweepAttempts,
  sessions: sweepSessions,
  'access tokens': sweepAccessTokens,
  'e-reader keys': sweepOpdsKeys,
  'activity older than a year': sweepAuditEvents,
  'emailed files': (db) => sweepAllMailItems(db),
  'sign-up links': sweepSignupTokens,
  'emailed links': sweepEmailTokens,
  'online voice counts': sweepSpeechUsage,
  'passkey challenges': sweepChallenges,
  'single sign-on states': sweepStates,
  'request counts': (db) => sweepPaceEvents(db),
  'hand-offs between requests': (db) => sweepHandoffs(db),
}

/**
 * Runs every sweep, each on its own, so one that fails doesn't keep the rest from running; then fails, naming the ones
 * that failed, with the first one's error as the cause.
 */
export async function sweepExpired(db: Pool): Promise<void> {
  const failed: string[] = []
  let cause: unknown
  for (const [what, sweep] of Object.entries(SWEEPS)) {
    try {
      await sweep(db)
    } catch (error) {
      logError(`sweep ${what}`, error)
      failed.push(what)
      cause ??= error
    }
  }
  if (failed.length > 0) throw new Error(`could not sweep ${failed.join(', ')}`, { cause })
}

/** A task with what the System page calls it and says it does. */
export interface ScheduledTask extends Task {
  title: string
  about: string
}

/** Everything Folio does on a schedule. */
export const TASKS: readonly ScheduledTask[] = [
  {
    name: 'sweeps',
    title: 'Clean-up',
    about:
      'Deletes what has expired, such as old sessions, sign-up links and keys, emailed files after 30 days, and activity older than a year.',
    everyMs: SWEEP_EVERY_MS,
    run: sweepExpired,
  },
  {
    name: 'feeds',
    title: 'Feeds',
    about: 'Checks the feeds readers follow for new posts.',
    everyMs: POLL_EVERY_MS,
    run: (db) => pollDueFeeds(db, fetchOptions()),
  },
]

/**
 * Starts the tasks in this process, once: the first request a process serves calls it. From then on the metrics give
 * each task's interval and its last success, read from `task_runs` at each scrape.
 */
export function startTasks(): boolean {
  const started = startScheduler(TASKS)
  if (started) watchTasks(TASKS, () => taskRuns(getDb()))
  return started
}
