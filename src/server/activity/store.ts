import '@tanstack/react-start/server-only'
import type { Db } from '../db.ts'

/** How many events a page of the Activity page shows. */
export const ACTIVITY_PAGE_SIZE = 100

/**
 * Where a page of events ended: the last event's time, to Postgres's microsecond, and its id, so the next page starts
 * exactly after it, never repeating one that shares its millisecond.
 */
export interface AuditCursor {
  at: string
  id: string
}

/** What to narrow the audit log to; every field left out narrows nothing. `until` is the first instant left out. */
export interface AuditQuery {
  userId?: number
  event?: string
  /** Every event whose name starts with this, such as `login.`. */
  eventPrefix?: string
  /** An address, or a range such as `203.0.113.0/24`, already checked to be one. */
  ip?: string
  since?: Date
  until?: Date
  after?: AuditCursor | null
}

export interface AuditRow {
  id: string
  /** The time to the microsecond, in UTC, as `2026-12-01T10:00:00.000000Z`. */
  at: string
  userId: number | null
  /** The account's name, or null for an event with no account or whose account was deleted. */
  username: string | null
  event: string
  ip: string | null
  detail: unknown
}

/**
 * A page of the audit log, newest first, narrowed by `query`, and the cursor of the next page, or null on the last.
 * Ordered by `(at, id)`, which `audit_events_at_id_idx` serves for a range of time alone.
 */
export async function listAuditEvents(
  db: Db,
  query: AuditQuery,
  limit = ACTIVITY_PAGE_SIZE,
): Promise<{ rows: AuditRow[]; next: AuditCursor | null }> {
  const { userId, event, eventPrefix, ip, since, until, after } = query
  const rows = await db<(Omit<AuditRow, 'userId'> & { userId: string | null })[]>`
    select a.id::text as id,
      to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
      a.user_id as "userId", u.username, a.event, host(a.ip) as ip, a.detail
    from audit_events a
    left join users u on u.id = a.user_id
    where true
      ${userId === undefined ? db`` : db`and a.user_id = ${userId}`}
      ${event === undefined ? db`` : db`and a.event = ${event}`}
      ${eventPrefix === undefined ? db`` : db`and starts_with(a.event, ${eventPrefix})`}
      ${ip === undefined ? db`` : db`and a.ip <<= ${ip}::inet`}
      ${since === undefined ? db`` : db`and a.at >= ${since}::timestamptz`}
      ${until === undefined ? db`` : db`and a.at < ${until}::timestamptz`}
      ${after ? db`and (a.at, a.id) < (${after.at}::timestamptz, ${after.id}::bigint)` : db``}
    order by a.at desc, a.id desc
    limit ${limit + 1}`
  const page = rows.slice(0, limit).map((row) => ({ ...row, userId: row.userId === null ? null : Number(row.userId) }))
  const last = page.at(-1)
  return { rows: page, next: rows.length > limit && last ? { at: last.at, id: last.id } : null }
}
