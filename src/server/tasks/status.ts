import '@tanstack/react-start/server-only'
import { can } from '../../shared/permissions.ts'
import { type TaskStatusView, taskHealth } from '../../shared/system/tasks.ts'
import { getDb } from '../db.ts'
import type { SessionUser } from '../sessions.ts'
import { taskRuns } from './store.ts'
import { TASKS } from './tasks.ts'

const isoOf = (date: Date | null) => date?.toISOString() ?? null

/**
 * What the System page shows the viewer: each scheduled task, in the order it is registered, with its last runs from
 * `task_runs`. Null for a viewer who may not see it. A row for a task no longer registered isn't shown.
 */
export async function systemPage(session: SessionUser, now = new Date()): Promise<{ tasks: TaskStatusView[] } | null> {
  if (!can(session.role, 'system.view')) return null
  const runs = new Map((await taskRuns(getDb())).map((run) => [run.name, run]))
  return {
    tasks: TASKS.map((task) => {
      const run = runs.get(task.name)
      const lastSucceededAt = isoOf(run?.lastSucceededAt ?? null)
      const lastFailedAt = isoOf(run?.lastFailedAt ?? null)
      return {
        name: task.name,
        title: task.title,
        about: task.about,
        everyMs: task.everyMs,
        health: taskHealth(task.everyMs, run ? { lastSucceededAt, lastFailedAt, runs: run.runs } : null, now),
        lastSucceededAt,
        lastFailedAt,
        lastError: run?.lastError ?? null,
        runs: run?.runs ?? 0,
        failures: run?.failures ?? 0,
      }
    }),
  }
}
