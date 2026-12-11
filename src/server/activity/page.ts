import '@tanstack/react-start/server-only'
import type { ActivityPageView } from '../../shared/activity/contract.ts'
import { detailPairs } from '../../shared/activity/detail.ts'
import { EVENT_GROUPS } from '../../shared/activity/events.ts'
import type { ActivityFilter } from '../../shared/activity/filter.ts'
import { can } from '../../shared/permissions.ts'
import { addDays, dayStartIn, isTimeZone } from '../../shared/reading-stats/days.ts'
import { type Db, getDb } from '../db.ts'
import { timeZoneOf } from '../reading-stats/store.ts'
import type { SessionUser } from '../sessions.ts'
import { findUserByUsername } from '../users.ts'
import { decodeAuditCursor, encodeAuditCursor, ipRange } from './query.ts'
import { type AuditQuery, listAuditEvents } from './store.ts'

/** The viewer's time zone, or UTC when none is known. */
export async function zoneOf(db: Db, userId: number): Promise<string> {
  const zone = await timeZoneOf(db, userId)
  return zone && isTimeZone(zone) ? zone : 'UTC'
}

type Narrowed = { query: AuditQuery } | { problem: 'ip' | null }

/**
 * What `filter` asks of the audit log: the account found by its name, an event or a group of them, the IP range, and
 * the days in `zone`, from the start of `from` up to the end of `to`. A filter that can match nothing answers why: a
 * problem to show for an IP that isn't one, none for a name no account has.
 */
export async function auditQueryFor(db: Db, filter: ActivityFilter, zone: string): Promise<Narrowed> {
  const query: AuditQuery = {}
  if (filter.ip !== undefined) {
    const ip = ipRange(filter.ip)
    if (!ip) return { problem: 'ip' }
    query.ip = ip
  }
  if (filter.user !== undefined) {
    const user = await findUserByUsername(db, filter.user)
    if (!user) return { problem: null }
    query.userId = user.id
  }
  if (filter.event !== undefined) {
    if (EVENT_GROUPS.includes(filter.event)) query.eventPrefix = filter.event
    else query.event = filter.event
  }
  if (filter.from !== undefined) query.since = dayStartIn(filter.from, zone)
  if (filter.to !== undefined) query.until = dayStartIn(addDays(filter.to, 1), zone)
  return { query }
}

/** What the Activity page shows `session`, narrowed by `filter`; null for a viewer who may not see it. */
export async function activityPage(session: SessionUser, filter: ActivityFilter): Promise<ActivityPageView | null> {
  if (!can(session.role, 'activity.view')) return null
  const db = getDb()
  const timeZone = await zoneOf(db, session.userId)
  const view = { filter, timeZone, events: [], next: null }
  const narrowed = await auditQueryFor(db, filter, timeZone)
  if (!('query' in narrowed)) return { ...view, problem: narrowed.problem }
  const after = filter.after === undefined ? null : decodeAuditCursor(filter.after)
  const { rows, next } = await listAuditEvents(db, { ...narrowed.query, after })
  return {
    ...view,
    events: rows.map((row) => ({
      id: row.id,
      at: new Date(row.at).toISOString(),
      username: row.username,
      event: row.event,
      ip: row.ip,
      detail: detailPairs(row.detail),
    })),
    next: next && encodeAuditCursor(next),
    problem: null,
  }
}
