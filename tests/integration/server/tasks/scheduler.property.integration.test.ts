import * as fc from 'fast-check'
import postgres, { type ReservedSql, type Sql } from 'postgres'
import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { closeDb, getDb, type Pool } from '~/server/db'
import { runTask, type Task, type TaskStore } from '~/server/tasks/scheduler'
import { postgresTaskStore } from '~/server/tasks/store'
import { databaseUrl } from '../../../support/server/db'
import { it, raw } from '../../../support/server/db-test'
import { assertProperty } from '../../../support/shared/arbitraries'

const INSTANCE_COUNT = 3
const TASK_NAME = 'property-scheduler-task'

interface LockPoolHandle {
  pool: Sql
  faultablePool: Pool
  getCurrentPid: () => number | null
  failNextUnlock: () => void
  reset: () => void
}

function createLockPoolHandle(): LockPoolHandle {
  const pool = postgres(databaseUrl, { max: 2, onnotice: () => {} })
  let currentPid: number | null = null
  let shouldFailNextUnlock = false

  const wrapReserved = (connection: ReservedSql): ReservedSql =>
    new Proxy(connection, {
      apply(target, thisArg, argArray: unknown[]) {
        const firstArg = argArray[0]
        if (
          shouldFailNextUnlock &&
          Array.isArray(firstArg) &&
          firstArg.every((part) => typeof part === 'string') &&
          firstArg.join('').includes('pg_advisory_unlock')
        ) {
          shouldFailNextUnlock = false
          return Promise.reject(new Error('simulated unlock rpc error'))
        }
        return Reflect.apply(target as (...args: unknown[]) => unknown, thisArg, argArray)
      },
      get(target, prop, receiver) {
        if (prop === 'release') {
          return () => {
            currentPid = null
            target.release()
          }
        }
        return Reflect.get(target, prop, receiver)
      },
    })

  const faultablePool: Pool = new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'reserve') {
        return async () => {
          const reserved = await target.reserve()
          const [row] = await reserved<{ pid: number }[]>`select pg_backend_pid() as pid`
          currentPid = row?.pid ?? null
          return wrapReserved(reserved)
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })

  return {
    pool,
    faultablePool,
    getCurrentPid: () => currentPid,
    failNextUnlock: () => {
      shouldFailNextUnlock = true
    },
    reset: () => {
      currentPid = null
      shouldFailNextUnlock = false
    },
  }
}

const handles: LockPoolHandle[] = Array.from({ length: INSTANCE_COUNT }, () => createLockPoolHandle())

afterAll(async () => {
  await Promise.all(handles.map((handle) => handle.pool.end({ timeout: 5 })))
  await closeDb()
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

interface ActiveInstance {
  lockPid: number
  lockHeld: boolean
  startedRun: boolean
  finish: (mode: 'ok' | 'fail') => void
  done: Promise<unknown>
}

interface AccountingModel {
  succeeded: number
  failed: number
  finishFailed: number
  crashedMidRun: number
}

type StepOp =
  | { kind: 'claim'; actor: number }
  | { kind: 'finish_ok'; actor: number }
  | { kind: 'finish_fail'; actor: number }
  | { kind: 'crash_backend'; actor: number; dropFinished: boolean }
  | { kind: 'unlock_failure'; actor: number }

const stepArb: fc.Arbitrary<StepOp> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.integer({ min: 0, max: INSTANCE_COUNT - 1 }).map((actor): StepOp => ({ kind: 'claim', actor })),
  },
  {
    weight: 3,
    arbitrary: fc.integer({ min: 0, max: INSTANCE_COUNT - 1 }).map((actor): StepOp => ({ kind: 'finish_ok', actor })),
  },
  {
    weight: 2,
    arbitrary: fc.integer({ min: 0, max: INSTANCE_COUNT - 1 }).map((actor): StepOp => ({ kind: 'finish_fail', actor })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({ actor: fc.integer({ min: 0, max: INSTANCE_COUNT - 1 }), dropFinished: fc.boolean() })
      .map(({ actor, dropFinished }): StepOp => ({ kind: 'crash_backend', actor, dropFinished })),
  },
  {
    weight: 2,
    arbitrary: fc
      .integer({ min: 0, max: INSTANCE_COUNT - 1 })
      .map((actor): StepOp => ({ kind: 'unlock_failure', actor })),
  },
)

/** Ensures an unlock failure step is exercised frequently across runs alongside random interleavings. */
const stepsArb: fc.Arbitrary<StepOp[]> = fc.array(stepArb, { minLength: 4, maxLength: 14 })

async function waitForBackendExit(pid: number): Promise<void> {
  await vi.waitFor(
    async () => {
      const alive = await raw<{ pid: number }[]>`
        select pid from pg_stat_activity where datname = current_database() and pid = ${pid}`
      if (alive.length > 0) throw new Error(`backend ${pid} still alive in pg_stat_activity`)
    },
    { timeout: 1000, interval: 10 },
  )
}

async function queryActiveAdvisoryLocks(): Promise<number[]> {
  const rows = await raw<{ pid: number }[]>`
    select l.pid from pg_locks l
    join pg_database d on d.oid = l.database
    where l.locktype = 'advisory' and l.granted and d.datname = current_database()`
  return rows.map((row) => row.pid)
}

async function queryTaskCounters(): Promise<{ runs: number; failures: number }> {
  const [row] = await raw<{ runs: number; failures: number }[]>`
    select runs, failures from task_runs where name = ${TASK_NAME}`
  return row ?? { runs: 0, failures: 0 }
}

async function assertInvariants(
  active: readonly (ActiveInstance | null)[],
  terminatedPids: ReadonlySet<number>,
  model: AccountingModel,
): Promise<void> {
  const heldRunners = active.filter((inst): inst is ActiveInstance => Boolean(inst?.lockHeld))
  const activeLockPids = await queryActiveAdvisoryLocks()

  /** MutualExclusionWhileLockHeld: at most one lock-holding runner and at most one advisory lock in Postgres. */
  expect(heldRunners.length).toBeLessThanOrEqual(1)
  expect(activeLockPids.length).toBeLessThanOrEqual(1)
  if (heldRunners.length === 1) {
    expect(activeLockPids).toEqual([heldRunners[0]?.lockPid])
  } else {
    expect(activeLockPids).toEqual([])
  }

  /** NoOrphanedLockAfterCrash: no terminated backend holds any row in pg_locks. */
  if (terminatedPids.size > 0) {
    const pids = [...terminatedPids]
    const orphaned = await raw<{ pid: number }[]>`
      select pid from pg_locks where pid = any(${pids}::int[])`
    expect(orphaned).toEqual([])
  }

  /** AccountingBound: runs = succeeded + failed + finishFailed + in-flight started runs + crashedMidRun. */
  const counters = await queryTaskCounters()
  const inFlightStarted = active.filter((inst) => inst?.startedRun).length
  const completed = model.succeeded + model.failed + model.finishFailed
  expect(counters.failures).toBe(model.failed)
  expect(counters.runs).toBeGreaterThanOrEqual(completed)
  expect(counters.runs - completed).toBe(inFlightStarted + model.crashedMidRun)
}

describe('task scheduler Postgres invariants (TaskScheduler.tla)', () => {
  it('preserves MutualExclusionWhileLockHeld, NoOrphanedLockAfterCrash and AccountingBound across random 3-instance interleavings', async ({
    sql,
  }) => {
    await assertProperty(
      fc.asyncProperty(stepsArb, async (steps) => {
        await sql`delete from task_runs where name = ${TASK_NAME}`
        for (const handle of handles) handle.reset()

        const active: (ActiveInstance | null)[] = Array.from({ length: INSTANCE_COUNT }, () => null)
        const skipFinishedOnActor = Array.from({ length: INSTANCE_COUNT }, () => false)
        const terminatedPids = new Set<number>()
        const model: AccountingModel = { succeeded: 0, failed: 0, finishFailed: 0, crashedMidRun: 0 }

        try {
          for (const step of steps) {
            const targetActor =
              step.kind === 'claim'
                ? step.actor
                : step.kind === 'crash_backend' || step.kind === 'unlock_failure'
                  ? active.findIndex((inst) => inst?.lockHeld)
                  : active[step.actor] !== null
                    ? step.actor
                    : active.findIndex((inst) => inst !== null)

            const actor = targetActor >= 0 ? targetActor : step.actor
            const handle = handles[actor] as LockPoolHandle
            const running = active[actor] ?? null

            if (step.kind === 'claim' && running === null) {
              const baseStore = postgresTaskStore(getDb(), handle.faultablePool)
              const store: TaskStore = {
                claim: baseStore.claim,
                started: baseStore.started,
                finished: async (name, error) => {
                  if (skipFinishedOnActor[actor]) {
                    skipFinishedOnActor[actor] = false
                    throw new Error('simulated process crash before finished')
                  }
                  await baseStore.finished(name, error)
                },
              }

              let resolveEnteredRun = () => {}
              const enteredRun = new Promise<void>((resolve) => {
                resolveEnteredRun = resolve
              })
              let resolveFinish: (mode: 'ok' | 'fail') => void = () => {}
              const waitToFinish = new Promise<'ok' | 'fail'>((resolve) => {
                resolveFinish = resolve
              })

              const task: Task = {
                name: TASK_NAME,
                everyMs: 1000,
                run: async () => {
                  resolveEnteredRun()
                  const mode = await waitToFinish
                  if (mode === 'fail') throw new Error('simulated task failure')
                },
              }

              const done = runTask(task, store, getDb())
              const race = await Promise.race([
                done.then((outcome) => ({ state: 'settled' as const, outcome })),
                enteredRun.then(() => ({ state: 'running' as const })),
              ])

              if (race.state === 'running') {
                const lockPid = handle.getCurrentPid()
                expect(lockPid).not.toBeNull()
                active[actor] = {
                  lockPid: lockPid as number,
                  lockHeld: true,
                  startedRun: true,
                  finish: resolveFinish,
                  done,
                }
              } else {
                expect(race.outcome).toBe('busy')
              }
            } else if ((step.kind === 'finish_ok' || step.kind === 'finish_fail') && running !== null) {
              const mode = step.kind === 'finish_ok' ? 'ok' : 'fail'
              running.finish(mode)
              const outcome = await running.done
              expect(outcome).toBe(mode === 'ok' ? 'succeeded' : 'failed')
              if (mode === 'ok') model.succeeded++
              else model.failed++
              active[actor] = null
            } else if (step.kind === 'crash_backend' && running !== null && running.lockHeld) {
              const crashedPid = running.lockPid
              await raw`select pg_terminate_backend(${crashedPid})`
              await waitForBackendExit(crashedPid)
              terminatedPids.add(crashedPid)
              running.lockHeld = false

              if (step.dropFinished) {
                /** Model process death between started() and finished(): finished() never writes to task_runs. */
                skipFinishedOnActor[actor] = true
                running.finish('ok')
                await expect(running.done).rejects.toThrow('simulated process crash before finished')
                model.crashedMidRun++
                active[actor] = null
              }
            } else if (step.kind === 'unlock_failure' && running !== null && running.lockHeld) {
              const unlockPid = running.lockPid
              handle.failNextUnlock()
              running.finish('ok')
              const outcome = await running.done
              expect(outcome).toBe('succeeded')
              /**
               * postgresTaskStore must terminate the backend on unlock RPC failure so the advisory lock is never
               * returned to the pool while still held.
               */
              await waitForBackendExit(unlockPid)
              terminatedPids.add(unlockPid)
              model.succeeded++
              active[actor] = null
            }

            await assertInvariants(active, terminatedPids, model)
          }
        } finally {
          for (let i = 0; i < active.length; i++) {
            const leftover = active[i]
            if (!leftover) continue
            leftover.finish('ok')
            await leftover.done.catch(() => {})
            active[i] = null
          }
        }

        /** After draining all active instances, no advisory lock remains in Postgres. */
        expect(await queryActiveAdvisoryLocks()).toEqual([])
      }),
      { numRuns: 20 },
    )
  })
})
