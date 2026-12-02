import { matchesQuery } from '../lib/search.ts'
import { type HighlightColor, isHighlightColor } from './colors.ts'

/** The longest query kept, the library search's length. */
export const HIGHLIGHT_QUERY_MAX = 120

/** What the Highlights page narrows by: words in the passage or note, a colour, and only those with a note. */
export interface HighlightFilter {
  q?: string
  color?: HighlightColor
  noted?: true
}

/**
 * The query string's text for `value`. The router reads `?q=1984` as the number 1984 and `?q=true` as a boolean, so
 * those count as text too.
 */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

/**
 * The filter in a query string, as the router or a form reads it: `q` trimmed and cut to `HIGHLIGHT_QUERY_MAX`, a
 * known `color`, and `noted` for `noted=1` or `noted=true`. Anything else is dropped.
 */
export function parseHighlightFilter(search: Record<string, unknown>): HighlightFilter {
  const filter: HighlightFilter = {}
  const q = textOf(search.q)?.trim().slice(0, HIGHLIGHT_QUERY_MAX).trim()
  if (q) filter.q = q
  if (isHighlightColor(search.color)) filter.color = search.color
  const noted = textOf(search.noted)
  if (noted === '1' || noted === 'true') filter.noted = true
  return filter
}

/** Whether the filter narrows anything. */
export function isFiltering(filter: HighlightFilter): boolean {
  return filter.q !== undefined || filter.color !== undefined || filter.noted === true
}

/**
 * Whether a highlight passes the filter. The query folds case and accents as the library and in-book searches do,
 * and every word must be in the passage or the note.
 */
export function matchesHighlight(
  filter: HighlightFilter,
  highlight: { text: string; note: string | null; color: string },
): boolean {
  if (filter.color && highlight.color !== filter.color) return false
  if (filter.noted && !highlight.note) return false
  return filter.q === undefined || matchesQuery(filter.q, [highlight.text, highlight.note ?? ''])
}
