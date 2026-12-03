import { type HighlightColor, isHighlightColor } from '../../shared/highlights/colors.ts'
import { MAX_NOTE } from '../../shared/highlights/limits.ts'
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

export function parseUpdate(value: unknown): UpdateInput | null {
  if (!isObject(value)) return null
  if (value.intent === 'delete') return only(value, ['intent']) ? { intent: 'delete' } : null
  if (value.intent !== 'update' || !only(value, ['intent', 'color', 'note'])) return null
  if (!('color' in value) && !('note' in value)) return null
  const out: UpdateInput = { intent: 'update' }
  if ('color' in value) {
    if (!isHighlightColor(value.color)) return null
    out.color = value.color
  }
  if ('note' in value) {
    const cleaned = value.note === undefined ? undefined : parseNote(value.note)
    if (cleaned === undefined) return null
    out.note = cleaned
  }
  return out
}
