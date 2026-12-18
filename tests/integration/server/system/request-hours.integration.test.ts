import postgres from 'postgres'
import { afterAll, afterEach, describe, expect, vi } from 'vitest'
import { closeDb } from '~/server/db'
import { measureAppRequest } from '~/server/request-metrics'
import {
  countRequest,
  requestTotals,
  resetRequestCounts,
  sweepRequestHours,
  writeRequestCounts,
} from '~/server/system/request-hours'
import { databaseUrl } from '../../../support/server/db'
import { it, raw } from '../../../support/server/db-test'

afterEach(() => {
  resetRequestCounts()
})
afterAll(async () => {
  await closeDb()
})

const HOUR = 60 * 60 * 1000

/** The start of the hour `back` hours before the one under way, by the database's clock. */
async function hourAgo(back: number): Promise<Date> {
  const [row] = await raw<{ hour: Date }[]>`
    select date_trunc('hour', now(), 'UTC') - make_interval(hours => ${back}) as hour`
  return row?.hour ?? new Date(Number.NaN)
}

async function hourRow(back: number, requests: number, errors = 0, slow = 0): Promise<void> {
  await raw`
    insert into request_hours (hour, requests, errors, slow)
    values (${await hourAgo(back)}, ${requests}, ${errors}, ${slow})`
}

const rows = () => raw<{ hour: Date; requests: string; errors: string; slow: string }[]>`
  select hour, requests, errors, slow from request_hours order by hour`

describe('writeRequestCounts', () => {
  it('adds two processes’ tallies over the same two hours, written at once, with no deadlock', async () => {
    const [first, second] = [await hourAgo(1), await hourAgo(0)]
    const one = postgres(databaseUrl, { max: 1, onnotice: () => {} })
    const two = postgres(databaseUrl, { max: 1, onnotice: () => {} })
    const blocker = postgres(databaseUrl, { max: 1, onnotice: () => {} })
    try {
      await raw`insert into request_hours (hour, requests) values (${first}, 1), (${second}, 1)`
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      /** Holds the older hour's row, so both writes wait on it and then meet over the newer one. */
      const holding = blocker.begin(async (tx) => {
        await tx`select 1 from request_hours where hour = ${first} for update`
        await held
      })
      await vi.waitFor(async () => {
        const [locked] = await raw<{ n: number }[]>`
          select count(*)::int as n from pg_locks where relation = 'request_hours'::regclass and mode = 'RowShareLock'`
        if (!locked?.n) throw new Error('the row isn’t held yet')
      })

      countRequest(200, 1, new Date(second.getTime() + 5))
      countRequest(500, 1, new Date(first.getTime() + 5))
      const writeOne = writeRequestCounts(one)
      countRequest(200, 2000, new Date(first.getTime() + 5))
      countRequest(200, 1, new Date(second.getTime() + 5))
      const writeTwo = writeRequestCounts(two)

      await vi.waitFor(async () => {
        const [waiting] = await raw<{ n: number }[]>`
          select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`
        if ((waiting?.n ?? 0) < 2) throw new Error('both writes aren’t waiting yet')
      })
      release()
      await Promise.all([holding, writeOne, writeTwo])

      expect((await rows()).map((row) => [row.hour.getTime(), row.requests, row.errors, row.slow])).toEqual([
        [first.getTime(), '3', '1', '1'],
        [second.getTime(), '3', '0', '0'],
      ])
    } finally {
      await Promise.all([one.end(), two.end(), blocker.end()])
    }
  })

  it('writes nothing when nothing was counted', async () => {
    await writeRequestCounts(raw)
    expect(await rows()).toEqual([])
  })
})

describe('requestTotals', () => {
  it('is empty, with no oldest hour, before the first write', async () => {
    expect(await requestTotals(raw)).toEqual({
      day: { requests: 0, errors: 0, slow: 0 },
      month: { requests: 0, errors: 0, slow: 0 },
      since: null,
    })
  })

  it('sums the last 24 and 720 hours, the hour under way included, and names the oldest hour kept', async () => {
    await hourRow(0, 1, 1, 0)
    await hourRow(23, 10, 0, 1)
    await hourRow(24, 100, 0, 0)
    await hourRow(719, 1000, 1, 0)
    await hourRow(720, 10000, 0, 0)

    const totals = await requestTotals(raw)

    expect(totals.day).toEqual({ requests: 11, errors: 1, slow: 1 })
    expect(totals.month).toEqual({ requests: 1111, errors: 2, slow: 1 })
    expect(totals.since).toBe((await hourAgo(720)).toISOString())
  })

  it('counts whole UTC hours in a time zone half an hour off UTC', async () => {
    const india = postgres(databaseUrl, { max: 1, onnotice: () => {}, connection: { TimeZone: 'Asia/Kolkata' } })
    try {
      /** 16:15 in India, where its own hour started at 10:30 UTC. */
      const now = new Date('2026-12-18T10:45:00Z')
      const utcHour = (back: number) => new Date(Date.parse('2026-12-18T10:00:00Z') - back * HOUR)
      await raw`
        insert into request_hours (hour, requests)
        values (${utcHour(0)}, 1), (${utcHour(23)}, 10), (${utcHour(24)}, 100), (${utcHour(719)}, 1000),
          (${utcHour(720)}, 10000)`

      const totals = await requestTotals(india, now)

      expect(totals.day.requests).toBe(11)
      expect(totals.month.requests).toBe(1111)
    } finally {
      await india.end()
    }
  })
})

describe('sweepRequestHours', () => {
  it('deletes the hours over 31 days old and keeps the rest', async () => {
    await hourRow(31 * 24 + 1, 1)
    await hourRow(31 * 24 - 2, 2)
    await hourRow(0, 3)
    await sweepRequestHours(raw)
    expect((await rows()).map((row) => row.requests)).toEqual(['2', '3'])
  })
})

describe('measureAppRequest', () => {
  it('counts a page and a handler that throws, as failed, but not the health check', async () => {
    const answer = (status: number) => async () => ({ response: new Response(null, { status }) })
    await measureAppRequest('GET', '/', answer(200))
    await expect(
      measureAppRequest('GET', '/account', async () => {
        throw new Error('the handler broke')
      }),
    ).rejects.toThrow('the handler broke')
    await measureAppRequest('GET', '/healthz', answer(200))
    await measureAppRequest('GET', '/healthz', answer(503))

    await writeRequestCounts(raw)

    const totals = await requestTotals(raw)
    expect(totals.day).toEqual({ requests: 2, errors: 1, slow: 0 })
    expect(Date.parse(totals.since ?? '')).toBeGreaterThan(Date.now() - 2 * HOUR)
  })
})
