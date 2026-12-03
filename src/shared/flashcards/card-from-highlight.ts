import { codePointCount } from '../lib/code-point-count.ts'
import { BACK_MAX } from './limits.ts'

const ELLIPSIS = '…'

/** `text` in at most `max` characters: whole when it fits, otherwise cut at a word and ended with an ellipsis. */
function cutAtWord(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  let head = chars.slice(0, max - 1).join('')
  if (!/\s/u.test(chars[max - 1] ?? '')) {
    const lastSpace = head.search(/\s\S*$/u)
    if (lastSpace > 0) head = head.slice(0, lastSpace)
  }
  return `${head.replace(/[\s\p{P}]+$/u, '')}${ELLIPSIS}`
}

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
