import { codePointCount } from '../lib/code-point-count.ts'
import { cutAtWord } from '../lib/cut-at-word.ts'
import { BACK_MAX } from './limits.ts'

/**
 * The back of a card made from a highlight: the passage, cut to fit a card's back at a word with an ellipsis, then
 * the reader's note on a new line when it fits after the passage.
 */
export function cardBackFromHighlight(text: string, note: string | null): string {
  const passage = cutAtWord(text.trim(), BACK_MAX)
  const cleanNote = note?.trim() ?? ''
  if (!cleanNote) return passage
  const withNote = `${passage}\n${cleanNote}`
  return codePointCount(withNote) <= BACK_MAX ? withNote : passage
}
