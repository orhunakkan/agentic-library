/** A task is late once this many of its intervals pass with no success. */
export const LATE_AFTER_INTERVALS = 3

/** How a scheduled task is doing: running as it should, late, or not run yet. */
export type TaskHealth = 'ok' | 'late' | 'waiting'

/** A scheduled task as the System page shows it. Times are ISO strings, or null for never. */
export interface TaskStatusView {
  name: string
  title: string
  about: string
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
 * Whether a task is running as it should at `now`: late with no success in its last three intervals, or none ever
 * though it has run, and waiting while it has never run.
 */
export function taskHealth(
  everyMs: number,
  run: { lastSucceededAt: string | null; runs: number } | null,
  now: Date,
): TaskHealth {
  if (!run || run.runs === 0) return 'waiting'
  if (run.lastSucceededAt === null) return 'late'
  return now.getTime() - new Date(run.lastSucceededAt).getTime() > LATE_AFTER_INTERVALS * everyMs ? 'late' : 'ok'
}
