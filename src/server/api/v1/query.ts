import '@tanstack/react-start/server-only'
import { isBookSlug } from '../../../shared/content/book-slug.ts'
import type { PageCursor } from '../../db.ts'
import { decodeCursor } from '../cursor.ts'

/** How many a page holds when `limit` is left out, and the most it may ask for. */
export const DEFAULT_LIMIT = 100
export const MAX_LIMIT = 200
const LIMIT = /^[1-9]\d{0,2}$/
/** An ISO 8601 time with its offset, as a client sends `updatedAfter`. */
const ISO_TIME = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/

export interface HighlightsQuery {
  book: string | null
  updatedAfter: string | null
  cursor: PageCursor | null
  limit: number
}

export interface CardsQuery {
  book: string | null
  due: boolean
  cursor: PageCursor | null
  limit: number
}

/** Each parameter once, and none but `allowed`; null otherwise. */
function single<K extends string>(params: URLSearchParams, allowed: readonly K[]): Partial<Record<K, string>> | null {
  const values: Partial<Record<K, string>> = {}
  for (const [key, value] of params) {
    const known = allowed.find((name) => name === key)
    if (known === undefined || values[known] !== undefined) return null
    values[known] = value
  }
  return values
}

function limitOf(value: string | undefined): number | null {
  if (value === undefined) return DEFAULT_LIMIT
  const limit = LIMIT.test(value) ? Number(value) : 0
  return limit >= 1 && limit <= MAX_LIMIT ? limit : null
}

function bookOf(value: string | undefined): string | null | false {
  if (value === undefined) return null
  return isBookSlug(value) ? value : false
}

const cursorOf = (value: string | undefined): PageCursor | null | false =>
  value === undefined ? null : (decodeCursor(value) ?? false)

function dueOf(value: string | undefined): boolean | null {
  if (value === undefined || value === 'false') return false
  if (value === 'true') return true
  return null
}

/** A time as UTC ISO, or false when it isn't an ISO time with an offset that names a real moment. */
export function timeOf(value: string | undefined): string | null | false {
  if (value === undefined) return null
  const match = ISO_TIME.exec(value)
  if (!match) return false
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return false
  const [, clock = '', , offset = 'Z'] = match
  const local = new Date(time + offsetMs(offset)).toISOString().slice(0, 19)
  return local === clock ? new Date(time).toISOString() : false
}

function offsetMs(offset: string): number {
  if (offset === 'Z') return 0
  const sign = offset.startsWith('-') ? -1 : 1
  return sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6))) * 60_000
}

export function parseHighlightsQuery(params: URLSearchParams): HighlightsQuery | null {
  const values = single(params, ['book', 'updatedAfter', 'cursor', 'limit'])
  if (!values) return null
  const book = bookOf(values.book)
  const updatedAfter = timeOf(values.updatedAfter)
  const cursor = cursorOf(values.cursor)
  const limit = limitOf(values.limit)
  if (book === false || updatedAfter === false || cursor === false || limit === null) return null
  return { book, updatedAfter, cursor, limit }
}

export function parseCardsQuery(params: URLSearchParams): CardsQuery | null {
  const values = single(params, ['book', 'due', 'cursor', 'limit'])
  if (!values) return null
  const book = bookOf(values.book)
  const cursor = cursorOf(values.cursor)
  const limit = limitOf(values.limit)
  const due = dueOf(values.due)
  if (book === false || cursor === false || limit === null || due === null) return null
  return { book, due, cursor, limit }
}
