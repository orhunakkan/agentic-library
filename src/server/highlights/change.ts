import { type HighlightColor, isHighlightColor } from '../../shared/highlights/colors.ts'
import { MAX_NOTE } from '../../shared/highlights/limits.ts'
import { type HighlightStyle, isHighlightStyle } from '../../shared/highlights/styles.ts'
import { parseTags } from '../../shared/highlights/tags.ts'
import { cleanText } from '../../shared/import/blocks.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isObject, only } from '../../shared/lib/json-shape.ts'

/** A change to a highlight, a book's or a repository's: its colour or note, or deleting it. */
export type UpdateInput = { intent: 'update'; color?: HighlightColor; note?: string | null } | { intent: 'delete' }

/** A highlight's note, cleaned: null for none, undefined when it isn't one. */
export function parseNote(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return undefined
  const text = cleanText(value, true).trim()
  if (codePointCount(text) > MAX_NOTE) return undefined
  return text || null
}

/** A change to a book's highlight: as `UpdateInput`, and its style, and its tags, the whole list each time. */
export type BookUpdateInput =
  | { intent: 'update'; color?: HighlightColor; style?: HighlightStyle; note?: string | null; tags?: string[] }
  | { intent: 'delete' }

export function parseUpdate(value: unknown): UpdateInput | null {
  return parseChange(value, ['intent', 'color', 'note'])
}

/** `parseUpdate` for a book's highlight, which can be drawn in another style and tagged. */
export function parseBookUpdate(value: unknown): BookUpdateInput | null {
  return parseChange(value, ['intent', 'color', 'style', 'note', 'tags'])
}

/** A change of the `fields` an update may carry. */
function parseChange(value: unknown, fields: readonly string[]): BookUpdateInput | null {
  if (!isObject(value)) return null
  if (value.intent === 'delete') return only(value, ['intent']) ? { intent: 'delete' } : null
  if (value.intent !== 'update' || !only(value, fields)) return null
  if (!fields.some((field) => field !== 'intent' && field in value)) return null
  const out: BookUpdateInput = { intent: 'update' }
  if ('color' in value) {
    if (!isHighlightColor(value.color)) return null
    out.color = value.color
  }
  if ('style' in value) {
    if (!isHighlightStyle(value.style)) return null
    out.style = value.style
  }
  if ('note' in value) {
    const cleaned = value.note === undefined ? undefined : parseNote(value.note)
    if (cleaned === undefined) return null
    out.note = cleaned
  }
  if ('tags' in value) {
    const tags = parseTags(value.tags)
    if (tags === null) return null
    out.tags = tags
  }
  return out
}
