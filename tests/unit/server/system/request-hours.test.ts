import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The rows each write sent, as `[hours, requests, errors, slow]`. A write fails while `failing` is set, and `during`
 * runs while a write is in flight.
 */
const fake = vi.hoisted(() => ({
  writes: [] as unknown[][],
  failing: false,
  during: undefined as (() => void) | undefined,
}))

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  const db = async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    fake.during?.()
    if (fake.failing) return Promise.reject(new Error('the database went away'))
    fake.writes.push(values)
    return Promise.resolve([])
  }
  return { ...actual, isDatabaseConfigured: vi.fn(() => true), getDb: vi.fn(() => db) }
})

import { isDatabaseConfigured } from '~/server/db'
import { requestContext } from '~/server/request-context'
import { countRequest, resetRequestCounts, WRITE_AFTER_MS } from '~/server/system/request-hours'

const at = (iso: string) => new Date(iso)

beforeEach(() => {
  vi.useFakeTimers()
  fake.writes = []
  fake.failing = false
  fake.during = undefined
})
afterEach(() => {
  resetRequestCounts()
  vi.useRealTimers()
})

/** Lets the timer's write run, and what it sent settle. */
async function writeDue(): Promise<void> {
  await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS)
}

describe('countRequest', () => {
  it('counts by the UTC hour, a 5xx as failed and over a second to start as slow', async () => {
    countRequest(200, 20, at('2026-12-18T09:05:00Z'))
    countRequest(503, 40, at('2026-12-18T09:59:59Z'))
    countRequest(404, 1001, at('2026-12-18T09:30:00Z'))
    countRequest(200, 1000, at('2026-12-18T09:31:00Z'))
    await writeDue()
    expect(fake.writes).toEqual([[['2026-12-18T09:00:00.000Z'], [4], [1], [1]]])
  })

  it('sets one timer for any number of counts, and none while idle', async () => {
    expect(vi.getTimerCount()).toBe(0)
    countRequest(200, 1, at('2026-12-18T09:00:00Z'))
    countRequest(200, 1, at('2026-12-18T09:00:01Z'))
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS - 1)
    expect(fake.writes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.writes).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10 * WRITE_AFTER_MS)
    expect(fake.writes).toHaveLength(1)
  })

  it('writes a tally over two hours oldest first, whatever order the requests came in', async () => {
    countRequest(200, 1, at('2026-12-18T10:00:01Z'))
    countRequest(200, 1, at('2026-12-18T09:59:59Z'))
    countRequest(500, 1, at('2026-12-18T10:00:02Z'))
    await writeDue()
    expect(fake.writes).toEqual([
      [
        ['2026-12-18T09:00:00.000Z', '2026-12-18T10:00:00.000Z'],
        [1, 2],
        [0, 1],
        [0, 0],
      ],
    ])
  })

  it('keeps a failed write’s counts, beside those that came meanwhile, logs it once and tries again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.failing = true
    fake.during = () => countRequest(500, 1, at('2026-12-18T09:10:00Z'))
    countRequest(200, 1, at('2026-12-18T09:00:00Z'))
    await writeDue()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(String(logged.mock.calls[0]?.[0])).toContain('the database went away')
    expect(vi.getTimerCount()).toBe(1)

    fake.failing = false
    fake.during = undefined
    await writeDue()
    expect(fake.writes).toEqual([[['2026-12-18T09:00:00.000Z'], [2], [1], [0]]])
  })

  it('tries a failed write again a minute later, with no request since', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.failing = true
    countRequest(503, 2000, at('2026-12-18T09:00:00Z'))
    await writeDue()
    expect(vi.getTimerCount()).toBe(1)
    fake.failing = false
    await writeDue()
    expect(fake.writes).toEqual([[['2026-12-18T09:00:00.000Z'], [1], [1], [1]]])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('sets its timer outside the request that counted, and doesn’t keep the process alive with it', () => {
    /** Node's own timers carry the context they were made in; the fake ones don't, so it is read as each is made. */
    const madeIn: unknown[] = []
    const fakeTimeout = globalThis.setTimeout
    const made = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((...args: Parameters<typeof setTimeout>) => {
      madeIn.push(requestContext.getStore())
      return fakeTimeout(...args)
    }) as typeof setTimeout)
    requestContext.run({ requestId: 'request-that-counted' }, () => countRequest(200, 1))
    expect(madeIn).toEqual([undefined])
    const timer = made.mock.results[0]?.value as NodeJS.Timeout | undefined
    expect(timer?.hasRef()).toBe(false)
  })

  it('counts nothing and sets no timer without a database', async () => {
    vi.mocked(isDatabaseConfigured).mockReturnValue(false)
    countRequest(200, 1, at('2026-12-18T09:00:00Z'))
    expect(vi.getTimerCount()).toBe(0)
    vi.mocked(isDatabaseConfigured).mockReturnValue(true)
    countRequest(200, 1, at('2026-12-18T09:00:00Z'))
    await writeDue()
    expect(fake.writes).toEqual([[['2026-12-18T09:00:00.000Z'], [1], [0], [0]]])
  })
})
