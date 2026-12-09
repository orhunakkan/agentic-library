import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, isDatabaseConfigured: vi.fn(() => true) }
})

import { isDatabaseConfigured } from '~/server/db'
import { POLL_EVERY_MS, startFeedPoller } from '~/server/feeds/poller'

/** Where the poller keeps its timer, so a dev server's reloaded module finds the one already running. */
const HOLDER = Symbol.for('folio.feed-poller')
const holder = globalThis as { [HOLDER]?: NodeJS.Timeout }

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  clearInterval(holder[HOLDER])
  delete holder[HOLDER]
  vi.useRealTimers()
})

describe('startFeedPoller', () => {
  it('polls every 2 minutes, on a timer that doesn’t keep the process alive', async () => {
    const poll = vi.fn(async () => 0)
    expect(startFeedPoller(poll)).toBe(true)
    expect(holder[HOLDER]?.hasRef()).toBe(false)
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS - 1)
    expect(poll).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(poll).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS)
    expect(poll).toHaveBeenCalledTimes(2)
  })

  it('starts once a process, even when its module is loaded again', async () => {
    const first = vi.fn(async () => 0)
    const second = vi.fn(async () => 0)
    expect(startFeedPoller(first)).toBe(true)
    vi.resetModules()
    const reloaded = await import('~/server/feeds/poller')
    expect(reloaded.startFeedPoller(second)).toBe(false)
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })

  it('skips a tick while the last poll is still running', async () => {
    let finish = () => {}
    const poll = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    startFeedPoller(poll)
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS * 3)
    expect(poll).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS)
    expect(poll).toHaveBeenCalledTimes(2)
  })

  it('logs a failed poll and keeps polling', async () => {
    const poll = vi.fn().mockRejectedValueOnce(new Error('database down')).mockResolvedValue(0)
    startFeedPoller(poll)
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS)
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('feed poller')
    await vi.advanceTimersByTimeAsync(POLL_EVERY_MS)
    expect(poll).toHaveBeenCalledTimes(2)
  })

  it('doesn’t start without a database', () => {
    vi.mocked(isDatabaseConfigured).mockReturnValueOnce(false)
    expect(startFeedPoller(vi.fn())).toBe(false)
    expect(holder[HOLDER]).toBeUndefined()
  })
})
