import { isOneOf } from '../lib/json-shape.ts'

/** How a highlight is drawn, in its colour: behind the text, under it or through it. */
export const HIGHLIGHT_STYLES = ['fill', 'underline', 'strikethrough'] as const

export type HighlightStyle = (typeof HIGHLIGHT_STYLES)[number]

export const DEFAULT_STYLE: HighlightStyle = 'fill'

export function isHighlightStyle(value: unknown): value is HighlightStyle {
  return isOneOf(value, HIGHLIGHT_STYLES)
}

export function knownStyle(value: string): HighlightStyle {
  return isHighlightStyle(value) ? value : DEFAULT_STYLE
}
