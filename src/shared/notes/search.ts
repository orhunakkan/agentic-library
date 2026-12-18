import { isObject } from '../lib/json-shape.ts'
import { searchParamText } from '../lib/search.ts'

/** The longest search kept, as the Highlights page's. */
export const NOTES_QUERY_MAX = 120

/** The Notes page's search in a query string: `q` trimmed and cut to NOTES_QUERY_MAX, or nothing. */
export function parseNotesSearch(search: Record<string, unknown>): { q?: string } {
  const q = searchParamText(search.q)?.trim().slice(0, NOTES_QUERY_MAX).trim()
  return q ? { q } : {}
}

/** The list loader's input as sent over RPC: the words searched for, or null. */
export const notesListInput = (data: unknown): { q: string | null } => ({
  q: isObject(data) ? (parseNotesSearch(data).q ?? null) : null,
})
