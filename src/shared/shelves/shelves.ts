import { codePointCount } from '../lib/code-point-count.ts'
import { naturalOrder } from '../lib/natural-order.ts'
import { foldText } from '../lib/search.ts'
import { isUuid } from '../uuid.ts'

export const SHELF_NAME_MAX = 40
export const MAX_SHELVES_PER_USER = 50
export const MAX_SHELF_BOOKS_PER_USER = 2000
export const SHELF_KEY_MAX = 160

export const shelfNameKey = (name: string): string => foldText(name)

/** How shelves are ordered, on the server and in the browser: by name, case and accents aside, numbers by value. */
export const byShelfName = (a: { name: string }, b: { name: string }): number => naturalOrder.compare(a.name, b.name)

export function cleanShelfName(raw: string): string | null {
  if (!raw.isWellFormed()) return null
  const name = raw
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim()
  if (codePointCount(name) < 1 || codePointCount(name) > SHELF_NAME_MAX) return null
  const key = shelfNameKey(name)
  return key && codePointCount(key) <= SHELF_KEY_MAX ? name : null
}

const PREFIX = 'shelf-'

export const shelfFilter = (id: string): string => `${PREFIX}${id}`

export function shelfIdOf(filter: string): string | null {
  if (!filter.startsWith(PREFIX)) return null
  const id = filter.slice(PREFIX.length)
  return isUuid(id) ? id : null
}
