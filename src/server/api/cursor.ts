import '@tanstack/react-start/server-only'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'

/**
 * Where a page of a keyset-ordered list ended: the last row's time and id. The time keeps Postgres's microseconds, so
 * the next page starts exactly after that row, never repeating one that shares its millisecond.
 */
export interface Cursor {
  at: string
  id: string
}

const MAX_CURSOR = 500
const BASE64URL = /^[A-Za-z0-9_-]+$/
const UTC_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify({ at: cursor.at, id: cursor.id })).toString('base64url')
}

/** The cursor a page answered with, or null for anything else. */
export function decodeCursor(value: string): Cursor | null {
  if (value.length > MAX_CURSOR || !BASE64URL.test(value)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!isObject(parsed) || !only(parsed, ['at', 'id'])) return null
  const { at, id } = parsed
  if (typeof at !== 'string' || !UTC_TIME.test(at) || !isUtcTime(at)) return null
  if (typeof id !== 'string' || !isUuid(id)) return null
  return { at, id }
}

/** Whether a UTC time names a real moment: its date and clock read back unchanged. */
function isUtcTime(value: string): boolean {
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
}
