import '@tanstack/react-start/server-only'
import type { TaskName } from '../../shared/system/tasks.ts'
import { sweepAccessTokens } from '../access-tokens/store.ts'
import { fetchOptions } from '../articles/actions.ts'
import { wakeTranscripts } from '../audiobooks/transcript-worker.ts'
import { sweepAuditEvents } from '../audit.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { sweepEmailTokens } from '../email/store.ts'
import { pollDueFeeds } from '../feeds/poll.ts'
import { sweepHandoffs } from '../handoffs.ts'
import { indexMissing } from '../library-search/index.ts'
import { sweepAttempts } from '../login-attempts.ts'
import { sweepAllMailItems } from '../mail-in/receive.ts'
import { watchTasks } from '../metrics.ts'
import { sweepApps } from '../oauth/store.ts'
import { sweepStates } from '../oidc/store.ts'
import { sweepOpdsKeys } from '../opds/keys.ts'
import { sweepOrganise } from '../organise/run.ts'
import { sweepPaceEvents } from '../pace.ts'
import { sweepChallenges } from '../passkeys/store.ts'
import { logError } from '../redact.ts'
import { sweepSessions } from '../sessions.ts'
import { sweepSignupTokens } from '../signup/store.ts'
import { sweepSpeechUsage } from '../speech/store.ts'
import { sweepRequestHours } from '../system/request-hours.ts'
import { sweepTwoStepSetups } from '../totp/store.ts'
import { deliverWebhooks } from '../webhooks/schedule.ts'
import { sweepDeliveries } from '../webhooks/store.ts'
import { startScheduler, type Task } from './scheduler.ts'
import { taskRuns } from './store.ts'

export const SWEEP_EVERY_MS = 60 * 60 * 1000

/** How often the due feeds are checked. */
export const POLL_EVERY_MS = 2 * 60 * 1000

/** How often chapters stored without search index rows, such as books imported before full-text search, are indexed. */
export const INDEX_EVERY_MS = 10 * 60 * 1000

/** How often webhooks that are due, such as ones to try again, are sent; new ones go seconds after their change. */
export const DELIVER_EVERY_MS = 60 * 1000

/** How often the work on transcripts is started again, such as after a restart; starting one starts it at once. */
export const TRANSCRIBE_EVERY_MS = 60 * 1000

/**
 * What the sweeps delete once it has expired or outlived the privacy page's retention, by what the System page and a
 * failure call it.
 */
const SWEEPS: Record<string, (db: Db) => Promise<unknown>> = {
  'sign-in attempts': sweepAttempts,
  sessions: sweepSessions,
  'access tokens': sweepAccessTokens,
  'e-reader keys': sweepOpdsKeys,
  'connected apps': sweepApps,
  'activity older than a year': sweepAuditEvents,
  'emailed files': sweepAllMailItems,
  'sign-up links': sweepSignupTokens,
  'emailed links': sweepEmailTokens,
  'online voice counts': sweepSpeechUsage,
  'passkey challenges': sweepChallenges,
  'single sign-on states': sweepStates,
  'request counts': sweepPaceEvents,
  'hand-offs between requests': sweepHandoffs,
  'unfinished two-step setups': sweepTwoStepSetups,
  'webhook deliveries': sweepDeliveries,
  'suggested shelves and tags': sweepOrganise,
  'request totals': sweepRequestHours,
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

/** A task Folio runs on a schedule, under one of the names the System page has text for. */
export interface ScheduledTask extends Task {
  name: TaskName
}

/** Everything Folio does on a schedule. */
export const TASKS: readonly ScheduledTask[] = [
  {
    name: 'sweeps',
    everyMs: SWEEP_EVERY_MS,
    run: sweepExpired,
  },
  {
    name: 'feeds',
    everyMs: POLL_EVERY_MS,
    run: (db) => pollDueFeeds(db, fetchOptions()),
  },
  {
    name: 'search index',
    everyMs: INDEX_EVERY_MS,
    run: indexMissing,
  },
  {
    name: 'webhooks',
    everyMs: DELIVER_EVERY_MS,
    run: deliverWebhooks,
  },
  {
    name: 'transcripts',
    everyMs: TRANSCRIBE_EVERY_MS,
    /** Only starts the work, which may take hours: a run that long would count as late. */
    run: async (db) => wakeTranscripts(db),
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
