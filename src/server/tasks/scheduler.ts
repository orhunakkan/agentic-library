import '@tanstack/react-start/server-only'
import { getDb, getLockDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { countTaskRun } from '../metrics.ts'
import { describeError, logError } from '../redact.ts'
import { requestContext } from '../request-context.ts'
import { postgresTaskStore } from './store.ts'

/** Work Folio does on its own, every `everyMs`, such as clearing expired rows. */
export interface Task {
  /** Names the task in `task_runs`, in its lock and on the System page. */
  name: string
  everyMs: number
  run: (db: Pool) => Promise<unknown>
}

/**
 * Where runs are recorded, and the lock that keeps two processes from running one task at once. The scheduler's own
 * is `task_runs` and a Postgres advisory lock (`store.ts`).
 */
export interface TaskStore {
  /** Takes the task's lock and answers how to give it back, or null while another process holds it. */
  claim: (name: string) => Promise<(() => Promise<void>) | null>
  started: (name: string) => Promise<void>
  /** Records the end of a run: `error` is null for a success, or the failure, redacted. */
  finished: (name: string, error: string | null) => Promise<void>
}

/**
 * A task's first run comes this long after the process starts, or after its interval if that is shorter, so a
 * process that restarts more often than an hourly task's interval still runs it.
 */
export const FIRST_RUN_AFTER_MS = 2 * 60 * 1000

const HOLDER = Symbol.for('folio.task-scheduler')
/**
 * Where each task's next timer is kept: on `globalThis`, so the dev server, which loads this module again after each
 * change, finds the scheduler already running instead of starting a second. Two processes: each process keeps its own
 * timers, and every task runs under an advisory lock, so only one process runs a task at a time.
 */
const holder = globalThis as { [HOLDER]?: Map<string, NodeJS.Timeout> }

export type RunOutcome = 'succeeded' | 'failed' | 'busy'

/**
 * Runs `task` once, if no other process is running it: records the start, then the success or the redacted failure,
 * and gives the lock back whatever happened. A failed task is logged too, and every outcome counts in the metrics.
 */
export async function runTask(task: Task, store: TaskStore, db: Pool): Promise<RunOutcome> {
  const outcome = await attempt(task, store, db)
  countTaskRun(task.name, outcome)
  return outcome
}

async function attempt(task: Task, store: TaskStore, db: Pool): Promise<RunOutcome> {
  const release = await store.claim(task.name)
  if (!release) return 'busy'
  try {
    await store.started(task.name)
    try {
      await task.run(db)
    } catch (error) {
      logError(`task ${task.name}`, error)
      await store.finished(task.name, describeError(error))
      return 'failed'
    }
    await store.finished(task.name, null)
    return 'succeeded'
  } finally {
    await release()
  }
}

/**
 * Starts running each task on its schedule, in this process, once. Timers don't keep the process alive, a tick is
 * skipped while the task's last run still goes, and a run that can't be recorded is logged. Answers whether it
 * started; without a database there is nothing to run.
 */
export function startScheduler(
  tasks: readonly Task[],
  { store, db = getDb }: { store?: TaskStore; db?: () => Pool } = {},
): boolean {
  if (holder[HOLDER] || !isDatabaseConfigured()) return false
  const timers = new Map<string, NodeJS.Timeout>()
  holder[HOLDER] = timers
  let taskStore = store
  const storeOf = () => (taskStore ??= postgresTaskStore(db(), getLockDb()))

  for (const task of tasks) {
    let running = false
    const tick = () => {
      schedule(task.everyMs)
      if (running) return
      running = true
      runTask(task, storeOf(), db())
        .catch((error) => logError(`task ${task.name}`, error))
        .finally(() => {
          running = false
        })
    }
    /**
     * Outside any request: the first request a process serves starts the scheduler, and a timer made inside its
     * context would carry that request's id and path into every run's log lines and error reports.
     */
    const schedule = (delay: number) => {
      const timer = requestContext.exit(() => setTimeout(tick, delay))
      timer.unref()
      timers.set(task.name, timer)
    }
    schedule(Math.min(task.everyMs, FIRST_RUN_AFTER_MS))
  }
  return true
}

/** Stops every task's timer, so the scheduler can start again: for tests, and a process that shuts down. */
export function stopScheduler(): void {
  for (const timer of holder[HOLDER]?.values() ?? []) clearTimeout(timer)
  delete holder[HOLDER]
}
