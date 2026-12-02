import { FRONT_MAX } from '../flashcards/limits.ts'
import { codePointCount } from '../lib/code-point-count.ts'

const ELLIPSIS = '…'

/** Where the term starts in `chars`, matching case-insensitively one character at a time; -1 when it isn't there. */
function indexOfTerm(chars: readonly string[], term: readonly string[]): number {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  for (let i = 0; i + term.length <= chars.length; i++) if (term.every((c, k) => same(chars[i + k] ?? '', c))) return i
  return -1
}

/** At most `room` characters of the sentence around the term, with an ellipsis where it is cut. */
function around(sentence: string, term: string, room: number): string {
  const chars = [...sentence]
  if (chars.length <= room) return sentence
  const termChars = [...term]
  const at = Math.max(indexOfTerm(chars, termChars), 0)
  const both = room - 2
  const start = at + Math.floor(termChars.length / 2) - Math.floor(both / 2)
  const text = (from: number, to: number) => chars.slice(from, to).join('')
  if (start <= 0) return `${text(0, room - 1).trimEnd()}${ELLIPSIS}`
  if (start + both >= chars.length) return `${ELLIPSIS}${text(chars.length - (room - 1), chars.length).trimStart()}`
  return `${ELLIPSIS}${text(start, start + both).trim()}${ELLIPSIS}`
}

/**
 * A flashcard for a saved word: the term and the sentence it was met in on the front, as `proud — “He was proud.”`,
 * the sentence cut around the term to fit the front's 200 characters; the definition, already within the back's
 * 500, on the back.
 */
export function wordCard(word: { term: string; sentence: string | null; definition: string }): {
  front: string
  back: string
} {
  if (!word.sentence) return { front: word.term, back: word.definition }
  const frame = codePointCount(`${word.term} — “”`)
  return { front: `${word.term} — “${around(word.sentence, word.term, FRONT_MAX - frame)}”`, back: word.definition }
}
