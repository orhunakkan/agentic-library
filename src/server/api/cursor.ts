import '@tanstack/react-start/server-only'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import type { PageCursor } from '../db.ts'

const MAX_CURSOR = 500
const BASE64URL = /^[A-Za-z0-9_-]+$/
const UTC_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/

export function encodeCursor(cursor: PageCursor): string {
  return Buffer.from(JSON.stringify({ at: cursor.at, id: cursor.id })).toString('base64url')
}

/** Decodes a base64url `{ at, id }` cursor whose time matches `timePattern` and whose id passes `isId`. */
export function decodeCursorWith(
  value: string,
  { timePattern, isId }: { timePattern: RegExp; isId: (id: string) => boolean },
): PageCursor | null {
  if (value.length > MAX_CURSOR || !BASE64URL.test(value)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!isObject(parsed) || !only(parsed, ['at', 'id'])) return null
  const { at, id } = parsed
  if (typeof at !== 'string' || !timePattern.test(at) || !isUtcTime(at)) return null
  if (typeof id !== 'string' || !isId(id)) return null
  return { at, id }
}

/** The cursor a page answered with, or null for anything else. */
export function decodeCursor(value: string): PageCursor | null {
  return decodeCursorWith(value, { timePattern: UTC_TIME, isId: isUuid })
}

/** Whether a UTC time names a real moment: its date and clock read back unchanged. */
export function isUtcTime(value: string): boolean {
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
}
