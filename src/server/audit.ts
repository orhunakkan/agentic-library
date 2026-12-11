import '@tanstack/react-start/server-only'
import type { AuditEvent } from '../shared/activity/events.ts'
import type { Db } from './db.ts'
import { type Limit, overLimit } from './rate-limit.ts'

export type { AuditEvent }

export async function recordEvent(
  db: Db,
  event: AuditEvent,
  { userId = null, ip = null, detail = {} }: { userId?: number | null; ip?: string | null; detail?: object },
): Promise<void> {
  await db`
    insert into audit_events (user_id, event, ip, detail)
    values (${userId}, ${event}, ${ip}, ${db.json(detail as never)})`
}

export async function sweepAuditEvents(db: Db): Promise<number> {
  const rows = await db`delete from audit_events where at < now() - interval '365 days'`
  return rows.count
}

export async function ipEventTimes(db: Db, ip: string, event: AuditEvent, since: Date): Promise<Date[]> {
  const rows = await db<{ at: Date }[]>`
    select at from audit_events where event = ${event} and ip = ${ip}::inet and at > ${since}::timestamptz`
  return rows.map((r) => r.at)
}

/** Whether `ip` has made `event` as often as `limit` allows in its window, up to now. */
export async function ipOverLimit(db: Db, ip: string, event: AuditEvent, limit: Limit): Promise<boolean> {
  const now = new Date()
  const times = await ipEventTimes(db, ip, event, new Date(now.getTime() - limit.windowMs))
  return overLimit(times, limit, now)
}
