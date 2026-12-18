import '@tanstack/react-start/server-only'
import type { RequestTotals, ServerRequests } from '../../shared/system/overview.ts'
import { type Db, getDb, isDatabaseConfigured } from '../db.ts'
import { logError } from '../redact.ts'
import { requestContext } from '../request-context.ts'

/** A request that took longer than this to start answering counts as slow, as a streamed Ask answer does until it starts. */
export const SLOW_MS = 1000

/** How long counts wait in memory before they are added to `request_hours`. */
export const WRITE_AFTER_MS = 60 * 1000

/** How long `request_hours` keeps an hour. */
const KEEP_DAYS = 31

/**
 * This process's counts not yet written, by the UTC hour they fall in, as an ISO time. Two processes: each counts its
 * own requests here and adds them to the same rows of `request_hours`, so the rows hold the site's totals.
 */
let tally = new Map<string, RequestTotals>()

/**
 * The timer that writes the tally, set by the first count after a write and by a failed write; null while there is
 * nothing to write. Two processes: each writes its own tally on its own timer.
 */
let timer: NodeJS.Timeout | null = null

const startOfHour = (at: Date) => {
  const hour = new Date(at)
  hour.setUTCMinutes(0, 0, 0)
  return hour.toISOString()
}

function add(hour: string, counts: RequestTotals): void {
  const kept = tally.get(hour) ?? { requests: 0, errors: 0, slow: 0 }
  tally.set(hour, {
    requests: kept.requests + counts.requests,
    errors: kept.errors + counts.errors,
    slow: kept.slow + counts.slow,
  })
}

/**
 * Sets the write's timer, unless one is set. Made outside the request's context, as the scheduler's are, so the write's
 * log lines don't carry that request's id. It doesn't keep the process alive.
 */
function writeLater(): void {
  if (timer) return
  timer = requestContext.exit(() =>
    setTimeout(() => {
      timer = null
      void writeRequestCounts(getDb())
    }, WRITE_AFTER_MS),
  )
  timer.unref()
}

/**
 * Counts a request the app answered with `status`, `ms` after it came, in this process's tally: as failed for a 5xx, and
 * as slow when it took over a second to start answering. The tally is written within a minute. Nothing is counted
 * without a database.
 */
export function countRequest(status: number, ms: number, now = new Date()): void {
  if (!isDatabaseConfigured()) return
  add(startOfHour(now), { requests: 1, errors: status >= 500 ? 1 : 0, slow: ms > SLOW_MS ? 1 : 0 })
  writeLater()
}

/**
 * Adds the tally to `request_hours` in one statement, leaving an empty tally for requests that come meanwhile. Each
 * hour's row is locked as it is added to, so two processes' writes of one hour both count; the hours go in oldest
 * first, so two processes whose tallies span the same two hours lock them in the same order and never deadlock. A write
 * that fails puts its counts back for the next try, which comes a minute later, and logs one line. A write that
 * commits but loses its connection before the answer is put back too, and counted twice: rare, and fine for totals.
 */
export async function writeRequestCounts(db: Db): Promise<void> {
  if (tally.size === 0) return
  const taken = [...tally].sort(([a], [b]) => (a < b ? -1 : 1))
  tally = new Map()
  try {
    await db`
      insert into request_hours (hour, requests, errors, slow)
      select * from unnest(
        ${taken.map(([hour]) => hour)}::timestamptz[],
        ${taken.map(([, counts]) => counts.requests)}::bigint[],
        ${taken.map(([, counts]) => counts.errors)}::bigint[],
        ${taken.map(([, counts]) => counts.slow)}::bigint[]
      ) as counted (hour, requests, errors, slow)
      order by hour
      on conflict (hour) do update set
        requests = request_hours.requests + excluded.requests,
        errors = request_hours.errors + excluded.errors,
        slow = request_hours.slow + excluded.slow`
  } catch (error) {
    for (const [hour, counts] of taken) add(hour, counts)
    logError('request totals could not be saved', error)
    writeLater()
  }
}

/** Drops the tally and its timer: for tests. */
export function resetRequestCounts(): void {
  if (timer) clearTimeout(timer)
  timer = null
  tally = new Map()
}

/**
 * The site's requests in the last 24 hours and the last 720 before `now`, the hour under way included, and the oldest
 * hour kept, or null before the first write. The hours are UTC's, as the rows are, whatever the session's time zone.
 */
export async function requestTotals(db: Db, now = new Date()): Promise<ServerRequests> {
  const [row] = await db<
    {
      day_requests: string
      day_errors: string
      day_slow: string
      month_requests: string
      month_errors: string
      month_slow: string
      since: Date | null
    }[]
  >`
    select
      coalesce(sum(requests) filter (where hour >= date_trunc('hour', ${now}::timestamptz, 'UTC') - interval '23 hours'), 0)::text
        as day_requests,
      coalesce(sum(errors) filter (where hour >= date_trunc('hour', ${now}::timestamptz, 'UTC') - interval '23 hours'), 0)::text
        as day_errors,
      coalesce(sum(slow) filter (where hour >= date_trunc('hour', ${now}::timestamptz, 'UTC') - interval '23 hours'), 0)::text as day_slow,
      coalesce(sum(requests) filter (where hour >= date_trunc('hour', ${now}::timestamptz, 'UTC') - interval '719 hours'), 0)::text
        as month_requests,
      coalesce(sum(errors) filter (where hour >= date_trunc('hour', ${now}::timestamptz, 'UTC') - interval '719 hours'), 0)::text
        as month_errors,
      coalesce(sum(slow) filter (where hour >= date_trunc('hour', ${now}::timestamptz, 'UTC') - interval '719 hours'), 0)::text
        as month_slow,
      min(hour) as since
    from request_hours`
  return {
    day: { requests: Number(row?.day_requests), errors: Number(row?.day_errors), slow: Number(row?.day_slow) },
    month: { requests: Number(row?.month_requests), errors: Number(row?.month_errors), slow: Number(row?.month_slow) },
    since: row?.since ? row.since.toISOString() : null,
  }
}

/** Deletes the hours over 31 days old. */
export async function sweepRequestHours(db: Db): Promise<void> {
  await db`delete from request_hours where hour < now() - make_interval(days => ${KEEP_DAYS})`
}
