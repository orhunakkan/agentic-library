import '@tanstack/react-start/server-only'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import { encodeCursor, isUtcTime } from '../api/cursor.ts'
import { isProxyEntry } from '../security.ts'
import type { AuditCursor } from './store.ts'

/**
 * `ip` when it is an IPv4 or IPv6 address, or a range of them such as `203.0.113.0/24`, which Postgres's `<<=` reads;
 * null for anything else, which the Activity page says it can't read. The check is TRUSTED_PROXIES', which also
 * refuses an IPv6 zone such as `fe80::1%eth0`, as Postgres's inet does.
 */
export const ipRange = (ip: string): string | null => (isProxyEntry(ip) ? ip : null)

/** A time in UTC to the microsecond, as `listAuditEvents` writes it. */
const MICROSECOND_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/
/** An audit event's id: a bigint, so at most 19 digits. */
const EVENT_ID = /^\d{1,19}$/

export const encodeAuditCursor: (cursor: AuditCursor) => string = encodeCursor

/** The cursor a page answered with, or null for anything else, which starts the list again. */
export function decodeAuditCursor(value: string): AuditCursor | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!isObject(parsed) || !only(parsed, ['at', 'id'])) return null
  const { at, id } = parsed
  if (typeof at !== 'string' || !MICROSECOND_TIME.test(at) || !isUtcTime(at)) return null
  if (typeof id !== 'string' || !EVENT_ID.test(id)) return null
  return { at, id }
}
