import { isObject } from '../lib/json-shape.ts'

/** The longest search kept, as the Highlights page's. */
export const NOTES_QUERY_MAX = 120

/**
 * The query string's text for `value`. The router reads `?q=1984` as the number 1984 and `?q=true` as a boolean, so
 * those count as text too.
 */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

/** The Notes page's search in a query string: `q` trimmed and cut to NOTES_QUERY_MAX, or nothing. */
export function parseNotesSearch(search: Record<string, unknown>): { q?: string } {
  const q = textOf(search.q)?.trim().slice(0, NOTES_QUERY_MAX).trim()
  return q ? { q } : {}
}

/** The list loader's input as sent over RPC: the words searched for, or null. */
export const notesListInput = (data: unknown): { q: string | null } => ({
  q: isObject(data) ? (parseNotesSearch(data).q ?? null) : null,
})
