import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => ({ pushPending: vi.fn() }))
const sync = vi.hoisted(() => ({ readwiseStatus: vi.fn() }))
vi.mock('~/server/readwise/push', () => push)
vi.mock('~/server/readwise/sync', () => sync)
vi.mock('~/server/db', () => ({ getDb: () => 'the pool' }))

import { catchUpReadwise, PUSH_DELAY_MS, scheduleReadwisePush } from '~/server/readwise/schedule'

const STATUS = {
  sent: 3,
  lastSentAt: null,
  waiting: 2,
  paused: false,
  lastError: null,
  nextAttemptAt: null,
}

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  push.pushPending.mockReset().mockResolvedValue({ outcome: 'sent', sent: 1 })
  sync.readwiseStatus.mockReset().mockResolvedValue(STATUS)
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  await vi.runAllTimersAsync()
  vi.useRealTimers()
  errors.mockRestore()
})

describe('scheduleReadwisePush', () => {
  it('pushes 15 seconds later, and not before', async () => {
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS - 1)
    expect(push.pushPending).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(push.pushPending).toHaveBeenCalledExactlyOnceWith('the pool', 7)
    expect(PUSH_DELAY_MS).toBe(15_000)
  })

  it('shares one push among the calls for one reader before it starts', async () => {
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(5_000)
    scheduleReadwisePush(7)
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending).toHaveBeenCalledTimes(1)
  })

  it('runs once more after a burst whose later writes hadn’t settled by its push, so none is left waiting', async () => {
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(7_000)
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS - 7_000)
    expect(push.pushPending).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS * 2)
    expect(push.pushPending).toHaveBeenCalledTimes(2)
  })

  it('runs once for each reader', async () => {
    scheduleReadwisePush(7)
    scheduleReadwisePush(8)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending.mock.calls.map((call) => call[1])).toEqual([7, 8])
  })

  it('schedules a new run for a call after the last one has started', async () => {
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending).toHaveBeenCalledTimes(2)
  })

  it('tries again later when another push held the lease, so what changed meanwhile isn’t left waiting', async () => {
    push.pushPending.mockResolvedValueOnce({ outcome: 'running', sent: 0 })
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending).toHaveBeenCalledTimes(2)
  })

  it('logs a failed push and never throws to the caller', async () => {
    push.pushPending.mockRejectedValueOnce(new Error('the database went away'))
    expect(() => scheduleReadwisePush(7)).not.toThrow()
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[readwise push\] /)
    scheduleReadwisePush(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(push.pushPending).toHaveBeenCalledTimes(2)
  })
})

describe('catchUpReadwise', () => {
  it('schedules a push when the reader has a token and something is waiting', async () => {
    catchUpReadwise(7)
    await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    expect(sync.readwiseStatus).toHaveBeenCalledExactlyOnceWith('the pool', 7)
    expect(push.pushPending).toHaveBeenCalledExactlyOnceWith('the pool', 7)
  })

  it('does nothing with no token, nothing waiting, or a refused token', async () => {
    for (const status of [null, { ...STATUS, waiting: 0 }, { ...STATUS, paused: true }]) {
      sync.readwiseStatus.mockResolvedValueOnce(status)
      catchUpReadwise(7)
      await vi.advanceTimersByTimeAsync(PUSH_DELAY_MS)
    }
    expect(push.pushPending).not.toHaveBeenCalled()
  })

  it('logs a failed check and never throws to the caller', async () => {
    sync.readwiseStatus.mockRejectedValueOnce(new Error('the database went away'))
    expect(() => catchUpReadwise(7)).not.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[readwise catch-up\] /)
    expect(push.pushPending).not.toHaveBeenCalled()
  })
})
