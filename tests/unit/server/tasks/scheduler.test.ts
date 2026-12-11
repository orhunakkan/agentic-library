import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, isDatabaseConfigured: vi.fn(() => true) }
})

import { isDatabaseConfigured, type Pool } from '~/server/db'
import { metricsText, resetMetrics } from '~/server/metrics'
import {
  FIRST_RUN_AFTER_MS,
  runTask,
  startScheduler,
  stopScheduler,
  type Task,
  type TaskStore,
} from '~/server/tasks/scheduler'

/** Where the scheduler keeps each task's next timer, so a dev server's reloaded module finds the one running. */
const HOLDER = Symbol.for('folio.task-scheduler')
const holder = globalThis as { [HOLDER]?: Map<string, NodeJS.Timeout> }

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** Stands in for the database the tasks are handed; these tests' tasks never use it. */
const DB = {} as Pool

/** The task_runs table and the advisory locks, kept in memory: what the scheduler recorded, and who holds a task. */
function memoryStore() {
  const held = new Set<string>()
  const runs = new Map<string, { started: number; succeeded: number; errors: string[] }>()
  const row = (name: string) => {
    const known = runs.get(name) ?? { started: 0, succeeded: 0, errors: [] }
    runs.set(name, known)
    return known
  }
  const store: TaskStore = {
    claim: vi.fn(async (name: string) => {
      if (held.has(name)) return null
      held.add(name)
      return async () => {
        held.delete(name)
      }
    }),
    started: vi.fn(async (name: string) => {
      row(name).started++
    }),
    finished: vi.fn(async (name: string, error: string | null) => {
      if (error === null) row(name).succeeded++
      else row(name).errors.push(error)
    }),
  }
  return { store, held, runs }
}

const task = (run: Task['run'], everyMs = HOUR, name = 'sweeps'): Task => ({ name, everyMs, run })

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  stopScheduler()
  vi.useRealTimers()
})

describe('startScheduler', () => {
  it('runs a task 2 minutes after the start, then once each interval, recording each run', async () => {
    const { store, runs } = memoryStore()
    const run = vi.fn(async () => {})
    expect(startScheduler([task(run)], { store, db: () => DB })).toBe(true)
    await vi.advanceTimersByTimeAsync(FIRST_RUN_AFTER_MS - 1)
    expect(run).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith(DB)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(run).toHaveBeenCalledTimes(2)
    expect(runs.get('sweeps')).toEqual({ started: 2, succeeded: 2, errors: [] })
  })

  it('runs a task with a shorter interval first after that interval', async () => {
    const { store } = memoryStore()
    const run = vi.fn(async () => {})
    startScheduler([task(run, MINUTE)], { store, db: () => DB })
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('keeps no timer that holds the process open, before or after a run', async () => {
    const { store } = memoryStore()
    startScheduler([task(async () => {}, MINUTE, 'often'), task(async () => {})], { store, db: () => DB })
    const timers = () => [...(holder[HOLDER]?.values() ?? [])]
    expect(timers()).toHaveLength(2)
    expect(timers().some((timer) => timer.hasRef())).toBe(false)
    await vi.advanceTimersByTimeAsync(FIRST_RUN_AFTER_MS)
    expect(timers()).toHaveLength(2)
    expect(timers().some((timer) => timer.hasRef())).toBe(false)
  })

  it('skips a tick while the task’s last run is still going, so runs never overlap', async () => {
    const { store } = memoryStore()
    let finish = () => {}
    let running = 0
    let most = 0
    const run = vi.fn(async () => {
      running++
      most = Math.max(most, running)
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      running--
    })
    startScheduler([task(run, MINUTE)], { store, db: () => DB })
    await vi.advanceTimersByTimeAsync(MINUTE * 5)
    expect(run).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(run).toHaveBeenCalledTimes(2)
    expect(most).toBe(1)
  })

  it('records a failure with its message, logs it, and runs the task again next time', async () => {
    const { store, runs } = memoryStore()
    const run = vi.fn().mockRejectedValueOnce(new Error('the disk is full')).mockResolvedValue(undefined)
    startScheduler([task(run, MINUTE)], { store, db: () => DB })
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(runs.get('sweeps')?.errors).toEqual([expect.stringContaining('Error: the disk is full')])
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('the disk is full')
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(runs.get('sweeps')).toMatchObject({ started: 2, succeeded: 1 })
  })

  it('leaves a task alone while another process holds it, and records nothing', async () => {
    const { store, held, runs } = memoryStore()
    held.add('sweeps')
    const run = vi.fn(async () => {})
    startScheduler([task(run, MINUTE)], { store, db: () => DB })
    await vi.advanceTimersByTimeAsync(MINUTE * 3)
    expect(run).not.toHaveBeenCalled()
    expect(runs.size).toBe(0)
  })

  it('gives the lock back after a failed run, and logs a store that fails without stopping the schedule', async () => {
    const { store, held } = memoryStore()
    startScheduler([task(vi.fn().mockRejectedValue(new Error('no')), MINUTE)], { store, db: () => DB })
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(held.size).toBe(0)
    vi.mocked(store.claim).mockRejectedValueOnce(new Error('database down'))
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('database down')
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(store.claim).toHaveBeenCalledTimes(3)
  })

  it('runs each task on its own schedule', async () => {
    const { store } = memoryStore()
    const often = vi.fn(async () => {})
    const hourly = vi.fn(async () => {})
    startScheduler([task(often, MINUTE, 'often'), task(hourly, HOUR, 'hourly')], { store, db: () => DB })
    await vi.advanceTimersByTimeAsync(FIRST_RUN_AFTER_MS)
    expect([often.mock.calls.length, hourly.mock.calls.length]).toEqual([2, 1])
  })

  it('starts once a process, even when its module is loaded again', async () => {
    const first = memoryStore()
    const second = memoryStore()
    const run = vi.fn(async () => {})
    expect(startScheduler([task(run, MINUTE)], { store: first.store, db: () => DB })).toBe(true)
    vi.resetModules()
    const reloaded = await import('~/server/tasks/scheduler')
    expect(reloaded.startScheduler([task(run, MINUTE)], { store: second.store, db: () => DB })).toBe(false)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(run).toHaveBeenCalledTimes(1)
    expect(second.store.claim).not.toHaveBeenCalled()
  })

  it('doesn’t start without a database', () => {
    vi.mocked(isDatabaseConfigured).mockReturnValueOnce(false)
    expect(startScheduler([task(vi.fn())])).toBe(false)
  })
})

describe('runTask’s metrics', () => {
  it('count each run by its outcome: succeeded, failed, or busy in another process', async () => {
    resetMetrics()
    const { store, held } = memoryStore()
    await runTask(
      task(async () => {}),
      store,
      DB,
    )
    await runTask(
      task(async () => {
        throw new Error('no table')
      }),
      store,
      DB,
    )
    held.add('sweeps')
    await runTask(
      task(async () => {}),
      store,
      DB,
    )
    const counted = (await metricsText()).split('\n').filter((line) => line.startsWith('folio_task_runs_total'))
    expect(counted).toEqual([
      'folio_task_runs_total{task="sweeps",outcome="succeeded"} 1',
      'folio_task_runs_total{task="sweeps",outcome="failed"} 1',
      'folio_task_runs_total{task="sweeps",outcome="busy"} 1',
    ])
  })
})
