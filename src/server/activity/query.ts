import '@tanstack/react-start/server-only'
import { isIP } from 'node:net'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import type { AuditCursor } from './store.ts'

const PREFIX_LENGTH = /^\d{1,3}$/

/**
 * `ip` when it is an IPv4 or IPv6 address, or a range of them such as `203.0.113.0/24`, which Postgres's `<<=` reads;
 * null for anything else, which the Activity page says it can't read.
 */
export function ipRange(ip: string): string | null {
  const [address = '', prefix, ...rest] = ip.split('/')
  const version = isIP(address)
  /** Node takes an IPv6 zone such as `fe80::1%eth0`, which Postgres's inet refuses. */
  if (version === 0 || rest.length > 0 || address.includes('%')) return null
  if (prefix === undefined) return ip
  if (!PREFIX_LENGTH.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)) return null
  return ip
}

/** A time in UTC to the microsecond, as `listAuditEvents` writes it. */
const MICROSECOND_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/
/** An audit event's id: a bigint, so at most 19 digits. */
const EVENT_ID = /^\d{1,19}$/

export const encodeAuditCursor = (cursor: AuditCursor): string =>
  Buffer.from(JSON.stringify({ at: cursor.at, id: cursor.id })).toString('base64url')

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
  if (typeof at !== 'string' || !MICROSECOND_TIME.test(at) || !isMoment(at)) return null
  if (typeof id !== 'string' || !EVENT_ID.test(id)) return null
  return { at, id }
}

/** Whether a UTC time names a real moment: its date and clock read back unchanged. */
function isMoment(value: string): boolean {
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
}
