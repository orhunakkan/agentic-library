import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const deliver = vi.hoisted(() => ({ deliverDue: vi.fn(), BATCH_SIZE: 50 }))
vi.mock('~/server/webhooks/deliver', () => deliver)
vi.mock('~/server/db', () => ({ getDb: () => 'the pool' }))

import type { Pool } from '~/server/db'
import { deliverWebhooks, NUDGE_DELAY_MS, nudgeWebhooks } from '~/server/webhooks/schedule'

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  deliver.deliverDue.mockReset().mockResolvedValue(1)
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  await vi.runAllTimersAsync()
  vi.useRealTimers()
  errors.mockRestore()
})

describe('nudgeWebhooks', () => {
  it('sends what is due five seconds later, once for the calls made before then', async () => {
    nudgeWebhooks()
    nudgeWebhooks()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS - 1)
    expect(deliver.deliverDue).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(deliver.deliverDue).toHaveBeenCalledExactlyOnceWith('the pool')
    expect(NUDGE_DELAY_MS).toBe(5_000)
    nudgeWebhooks()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS)
    expect(deliver.deliverDue).toHaveBeenCalledTimes(2)
  })

  it('goes on while a run was full, so a long queue doesn’t wait a minute for each batch', async () => {
    deliver.deliverDue.mockResolvedValueOnce(50).mockResolvedValueOnce(50).mockResolvedValueOnce(49)
    nudgeWebhooks()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS * 10)
    expect(deliver.deliverDue).toHaveBeenCalledTimes(3)
  })

  it('waits for a run still going, so slow receivers can’t fill the process with runs', async () => {
    let finish = (_sent: number) => {}
    deliver.deliverDue.mockReturnValueOnce(
      new Promise<number>((resolve) => {
        finish = resolve
      }),
    )
    nudgeWebhooks()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS)
    nudgeWebhooks()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS * 3)
    await deliverWebhooks('the pool' as unknown as Pool)
    expect(deliver.deliverDue).toHaveBeenCalledTimes(1)
    finish(1)
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS * 10)
    expect(deliver.deliverDue).toHaveBeenCalledTimes(2)
  })

  it('logs a run that fails, and never throws to the caller', async () => {
    deliver.deliverDue.mockRejectedValueOnce(new Error('the database went away'))
    expect(() => nudgeWebhooks()).not.toThrow()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS)
    expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[webhooks\] /)
    nudgeWebhooks()
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS)
    expect(deliver.deliverDue).toHaveBeenCalledTimes(2)
  })
})

describe('deliverWebhooks', () => {
  it('sends what is due now, and goes on when that was a full run', async () => {
    const pool = 'another pool' as unknown as Pool
    deliver.deliverDue.mockResolvedValueOnce(50)
    await deliverWebhooks(pool)
    expect(deliver.deliverDue).toHaveBeenCalledExactlyOnceWith(pool)
    await vi.advanceTimersByTimeAsync(NUDGE_DELAY_MS * 10)
    expect(deliver.deliverDue).toHaveBeenCalledTimes(2)
  })
})
