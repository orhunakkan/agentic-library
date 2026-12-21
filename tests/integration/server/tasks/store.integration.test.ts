import postgres from 'postgres'
import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { closeDb, getDb, getLockDb } from '~/server/db'
import { runTask, type Task } from '~/server/tasks/scheduler'
import { postgresTaskStore, taskRuns } from '~/server/tasks/store'
import { databaseUrl } from '../../../support/server/db'
import { it, raw } from '../../../support/server/db-test'

/** A second app process's own connections to the same database. */
const otherProcess = postgres(databaseUrl, { max: 2, onnotice: () => {} })

afterAll(async () => {
  await otherProcess.end()
  await closeDb()
})
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const rowOf = async (name: string) =>
  (
    await raw<
      {
        runs: number
        failures: number
        last_error: string | null
        started: boolean
        finished: boolean
        succeeded: boolean
        failed: boolean
      }[]
    >`
      select runs, failures, last_error, last_started_at is not null as started,
        last_finished_at is not null as finished, last_succeeded_at is not null as succeeded,
        last_failed_at is not null as failed
      from task_runs where name = ${name}`
  )[0]

describe('runTask with the Postgres store', () => {
  it('records a success', async () => {
    const run = vi.fn(async () => {})
    expect(
      await runTask({ name: 'sweeps', everyMs: 1000, run }, postgresTaskStore(getDb(), getLockDb()), getDb()),
    ).toBe('succeeded')
    expect(run).toHaveBeenCalledWith(getDb())
    expect(await rowOf('sweeps')).toEqual({
      runs: 1,
      failures: 0,
      last_error: null,
      started: true,
      finished: true,
      succeeded: true,
      failed: false,
    })
  })

  it('records a failure with its message, redacted, and keeps it after a later success', async () => {
    const failing: Task = {
      name: 'sweeps',
      everyMs: 1000,
      run: async () => {
        throw new Error('the AI refused the key sk-ant-hunter2hunter2')
      },
    }
    expect(await runTask(failing, postgresTaskStore(getDb(), getLockDb()), getDb())).toBe('failed')
    const failed = await rowOf('sweeps')
    expect(failed).toMatchObject({ runs: 1, failures: 1, succeeded: false, failed: true })
    expect(failed?.last_error).toContain('the AI refused the key sk-ant-[redacted]')
    expect(failed?.last_error).not.toContain('hunter2')
    await runTask({ ...failing, run: async () => {} }, postgresTaskStore(getDb(), getLockDb()), getDb())
    expect(await rowOf('sweeps')).toMatchObject({ runs: 2, failures: 1, succeeded: true, failed: true })
    expect((await rowOf('sweeps'))?.last_error).toContain('the AI refused the key')
  })

  it('keeps a long error to 4000 characters', async () => {
    const long: Task = {
      name: 'sweeps',
      everyMs: 1000,
      run: async () => {
        throw new Error('x'.repeat(10_000))
      },
    }
    await runTask(long, postgresTaskStore(getDb(), getLockDb()), getDb())
    expect((await rowOf('sweeps'))?.last_error).toHaveLength(4000)
  })

  it('runs a task once when two processes on one database tick together, and again once it is free', async () => {
    let calls = 0
    let finish = () => {}
    const slow: Task = {
      name: 'sweeps',
      everyMs: 1000,
      run: async () => {
        calls++
        await new Promise<void>((resolve) => {
          finish = resolve
        })
      },
    }
    const here = runTask(slow, postgresTaskStore(getDb(), getLockDb()), getDb())
    await vi.waitFor(() => expect(calls).toBe(1))
    expect(await runTask(slow, postgresTaskStore(otherProcess, otherProcess), otherProcess)).toBe('busy')
    finish()
    expect(await here).toBe('succeeded')
    expect((await rowOf('sweeps'))?.runs).toBe(1)

    const there = runTask(slow, postgresTaskStore(otherProcess, otherProcess), otherProcess)
    await vi.waitFor(() => expect(calls).toBe(2))
    finish()
    expect(await there).toBe('succeeded')
    expect((await rowOf('sweeps'))?.runs).toBe(2)
  })

  it('finishes more tasks started at once than the pool has connections, and leaves the pool free', async () => {
    const tasks: Task[] = Array.from({ length: 12 }, (_, i) => ({
      name: `task-${i}`,
      everyMs: 1000,
      run: (db) => db`select pg_sleep(0.05)`,
    }))
    const store = postgresTaskStore(getDb(), getLockDb())
    const outcomes = await Promise.all(tasks.map((task) => runTask(task, store, getDb())))
    expect(outcomes).toEqual(tasks.map(() => 'succeeded'))
    expect(await getDb()`select 1 as one`).toEqual([{ one: 1 }])
  })

  it('locks each task on its own', async () => {
    let finish = () => {}
    const slow: Task = {
      name: 'feeds',
      everyMs: 1000,
      run: () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    }
    const feeds = runTask(slow, postgresTaskStore(getDb(), getLockDb()), getDb())
    await vi.waitFor(async () => expect((await rowOf('feeds'))?.started).toBe(true))
    expect(
      await runTask(
        { ...slow, name: 'sweeps', run: async () => {} },
        postgresTaskStore(otherProcess, otherProcess),
        otherProcess,
      ),
    ).toBe('succeeded')
    finish()
    await feeds
  })

  it('finishes a run whose lock connection died, logging it, and leaves the task free', async () => {
    const run = vi.fn(async () => {
      /** Only this worker's database: pg_locks is the whole server's, and other workers hold advisory locks too. */
      await raw`
        select pg_terminate_backend(l.pid) from pg_locks l join pg_database d on d.oid = l.database
        where l.locktype = 'advisory' and l.granted and d.datname = current_database() and l.pid <> pg_backend_pid()`
    })
    expect(
      await runTask({ name: 'sweeps', everyMs: 1000, run }, postgresTaskStore(getDb(), getLockDb()), getDb()),
    ).toBe('succeeded')
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toMatch(/task lock/)
    expect((await rowOf('sweeps'))?.succeeded).toBe(true)
    expect(
      await runTask(
        { name: 'sweeps', everyMs: 1000, run: async () => {} },
        postgresTaskStore(otherProcess, otherProcess),
        otherProcess,
      ),
    ).toBe('succeeded')
  })

  it('gives the lock back when recording the start fails', async () => {
    const store = postgresTaskStore(getDb(), getLockDb())
    const broken = { ...store, started: vi.fn().mockRejectedValue(new Error('no table')) }
    const run = vi.fn(async () => {})
    await expect(runTask({ name: 'sweeps', everyMs: 1000, run }, broken, getDb())).rejects.toThrow('no table')
    expect(run).not.toHaveBeenCalled()
    expect(
      await runTask(
        { name: 'sweeps', everyMs: 1000, run },
        postgresTaskStore(otherProcess, otherProcess),
        otherProcess,
      ),
    ).toBe('succeeded')
  })
})

describe('taskRuns', () => {
  it('lists every task that has run, by name, with its times and last error', async () => {
    await runTask(
      { name: 'sweeps', everyMs: 1000, run: async () => {} },
      postgresTaskStore(getDb(), getLockDb()),
      getDb(),
    )
    const failing = async () => {
      throw new Error('feed host down')
    }
    await runTask({ name: 'feeds', everyMs: 1000, run: failing }, postgresTaskStore(getDb(), getLockDb()), getDb())
    const runs = await taskRuns(getDb())
    expect(runs.map((r) => [r.name, r.runs, r.failures, r.lastSucceededAt !== null, r.lastFailedAt !== null])).toEqual([
      ['feeds', 1, 1, false, true],
      ['sweeps', 1, 0, true, false],
    ])
    expect(runs[0]?.lastError).toContain('feed host down')
    expect(runs[1]?.lastStartedAt).toBeInstanceOf(Date)
  })
})
