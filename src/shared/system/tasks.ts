/** Every task Folio runs on a schedule, by the name it is stored under in `task_runs`. */
export const TASK_NAMES = ['sweeps', 'feeds', 'search index', 'webhooks', 'transcripts'] as const
export type TaskName = (typeof TASK_NAMES)[number]

/** A task is late once this many of its intervals pass with no success. */
export const LATE_AFTER_INTERVALS = 3

/**
 * How a scheduled task is doing: running as it should, late after earlier successes, failing with none yet, or not
 * run yet.
 */
export type TaskHealth = 'ok' | 'late' | 'failing' | 'waiting'

/**
 * A scheduled task as the System page shows it. Times are ISO strings, or null for never. The page says what the task
 * is called and what it does from its name, in the reader's language.
 */
export interface TaskStatusView {
  name: TaskName
  everyMs: number
  health: TaskHealth
  lastSucceededAt: string | null
  lastFailedAt: string | null
  /** The last failure's error, redacted, kept after later successes so it can still be read. */
  lastError: string | null
  runs: number
  failures: number
}

/**
 * Whether a task is running as it should at `now`: late with no success in its last three intervals, failing when it
 * has failed and never succeeded, and waiting until its first run has ended.
 */
export function taskHealth(
  everyMs: number,
  run: { lastSucceededAt: string | null; lastFailedAt: string | null; runs: number } | null,
  now: Date,
): TaskHealth {
  if (!run || run.runs === 0) return 'waiting'
  if (run.lastSucceededAt === null) return run.lastFailedAt === null ? 'waiting' : 'failing'
  return now.getTime() - new Date(run.lastSucceededAt).getTime() > LATE_AFTER_INTERVALS * everyMs ? 'late' : 'ok'
}
