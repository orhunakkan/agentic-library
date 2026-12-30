import '@tanstack/react-start/server-only'
import type { Db, Pool } from '../db.ts'
import { logError } from '../redact.ts'
import type { TaskStore } from './scheduler.ts'

/** The longest error `task_runs` keeps; a longer one, such as a deep stack, is cut. */
const ERROR_MAX = 4000

type ReservedConnection = Awaited<ReturnType<Pool['reserve']>>

async function releaseTaskLock(connection: ReservedConnection, name: string): Promise<void> {
  try {
    const [unlocked] = await connection<{ held: boolean }[]>`
      select pg_advisory_unlock(hashtext('folio.task.' || ${name})) as held`
    if (!unlocked?.held) logError('task lock', `${name}: the lock was gone before the run ended`)
  } catch (error) {
    /**
     * The lock may still be held, and a connection holding it must not go back to the pool: end it, which ends the
     * lock. If the connection is already gone, so is the lock.
     */
    logError('task lock', error)
    await connection`select pg_terminate_backend(pg_backend_pid())`.catch(() => {})
  } finally {
    connection.release()
  }
}

async function claimTaskLock(locks: Pool, name: string): Promise<(() => Promise<void>) | null> {
  const connection = await locks.reserve()
  try {
    const [row] = await connection<{ locked: boolean }[]>`
      select pg_try_advisory_lock(hashtext('folio.task.' || ${name})) as locked`
    if (!row?.locked) {
      connection.release()
      return null
    }
  } catch (error) {
    connection.release()
    throw error
  }
  return () => releaseTaskLock(connection, name)
}

/**
 * Records runs in `task_runs` through `db`, and locks each task with a session advisory lock on its own connection,
 * taken from `locks` for the run and given back with it. A process that dies mid-run loses its connection, and with it
 * the lock. `locks` is a pool of its own (`getLockDb`), so a run never waits for a connection another run holds.
 */
export function postgresTaskStore(db: Pool, locks: Pool): TaskStore {
  return {
    claim: (name) => claimTaskLock(locks, name),
    started: async (name) => {
      await db`
        insert into task_runs (name, last_started_at, runs) values (${name}, now(), 1)
        on conflict (name) do update set last_started_at = now(), runs = task_runs.runs + 1`
    },
    finished: async (name, error) => {
      if (error === null) {
        await db`update task_runs set last_finished_at = now(), last_succeeded_at = now() where name = ${name}`
        return
      }
      await db`
        update task_runs set last_finished_at = now(), last_failed_at = now(),
          last_error = ${error.slice(0, ERROR_MAX)}, failures = failures + 1
        where name = ${name}`
    },
  }
}

export interface TaskRun {
  name: string
  lastStartedAt: Date | null
  lastFinishedAt: Date | null
  lastSucceededAt: Date | null
  lastFailedAt: Date | null
  lastError: string | null
  runs: number
  failures: number
}

/** Every task that has run, by name. */
export async function taskRuns(db: Db): Promise<TaskRun[]> {
  const rows = await db<
    {
      name: string
      last_started_at: Date | null
      last_finished_at: Date | null
      last_succeeded_at: Date | null
      last_failed_at: Date | null
      last_error: string | null
      runs: number
      failures: number
    }[]
  >`select * from task_runs order by name`
  return rows.map((row) => ({
    name: row.name,
    lastStartedAt: row.last_started_at,
    lastFinishedAt: row.last_finished_at,
    lastSucceededAt: row.last_succeeded_at,
    lastFailedAt: row.last_failed_at,
    lastError: row.last_error,
    runs: row.runs,
    failures: row.failures,
  }))
}
