import { matchesQuery, searchParamText } from '../lib/search.ts'
import { type HighlightColor, isHighlightColor } from './colors.ts'
import { normaliseTag } from './tags.ts'

/** The longest query kept, the library search's length. */
export const HIGHLIGHT_QUERY_MAX = 120

/**
 * What the Highlights page narrows by: words in the passage, note or tags, a colour, only those with a note, and one
 * tag.
 */
export interface HighlightFilter {
  q?: string
  color?: HighlightColor
  noted?: true
  tag?: string
}

/**
 * The filter in a query string, as the router or a form reads it: `q` trimmed and cut to `HIGHLIGHT_QUERY_MAX`, a
 * known `color`, `noted` for `noted=1` or `noted=true`, and a `tag` as `normaliseTag` keeps it, including the tags
 * `true`, `false` and `null`, which the router reads as those values. Anything else is dropped.
 */
export function parseHighlightFilter(search: Record<string, unknown>): HighlightFilter {
  const filter: HighlightFilter = {}
  const q = searchParamText(search.q)?.trim().slice(0, HIGHLIGHT_QUERY_MAX).trim()
  if (q) filter.q = q
  if (isHighlightColor(search.color)) filter.color = search.color
  const noted = searchParamText(search.noted)
  if (noted === '1' || noted === 'true') filter.noted = true
  const tagText = search.tag === null ? 'null' : searchParamText(search.tag)
  const tag = tagText === undefined ? null : normaliseTag(tagText)
  if (tag) filter.tag = tag
  return filter
}

/** Whether the filter narrows anything. */
export function isFiltering(filter: HighlightFilter): boolean {
  return filter.q !== undefined || filter.color !== undefined || filter.noted === true || filter.tag !== undefined
}

/**
 * Whether a highlight passes the filter. The query folds case and accents as the library and in-book searches do,
 * and every word must be in the passage, the note or the tags. A `tag` must be one of the highlight's.
 */
export function matchesHighlight(
  filter: HighlightFilter,
  highlight: { text: string; note: string | null; color: string; tags: readonly string[] },
): boolean {
  if (filter.color && highlight.color !== filter.color) return false
  if (filter.noted && !highlight.note) return false
  if (filter.tag && !highlight.tags.includes(filter.tag)) return false
  return (
    filter.q === undefined || matchesQuery(filter.q, [highlight.text, highlight.note ?? '', highlight.tags.join(' ')])
  )
}
