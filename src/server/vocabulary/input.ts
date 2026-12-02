import { type PagePosition, parsePosition } from '~/shared/content/position'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import { collapse, lookupTerm, PASSAGE_MAX } from '../../shared/lookup/term.ts'
import { DEFINITION_MAX } from '../../shared/vocabulary/limits.ts'
import { clean } from '../ask/input.ts'

export interface SaveWordInput {
  book: string
  term: string
  position: PagePosition
  sentence: string | null
  lemma: string | null
  language: string
  definition: string
}

/** A Wiktionary language code, as the dictionary answer names its entry's language: `en`, `grc`, `zh-min-nan`. */
const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i
const LANGUAGE_MAX = 35

/** Cleaned text of at most `max` characters: `''` when blank, null when not text or too long. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const cleaned = collapse(clean(value))
  return codePointCount(cleaned) <= max ? cleaned : null
}

const term = (value: unknown) => (typeof value === 'string' ? lookupTerm(clean(value)) : null)

const KEYS = ['book', 'term', 'position', 'sentence', 'lemma', 'language', 'definition']

export function parseSaveWord(value: unknown): SaveWordInput | null {
  if (!isObject(value) || !only(value, KEYS)) return null
  const position = parsePosition(value.position)
  const word = term(value.term)
  const lemma = value.lemma === undefined ? null : term(value.lemma)
  const sentence = value.sentence === undefined ? '' : text(value.sentence, PASSAGE_MAX)
  const definition = text(value.definition, DEFINITION_MAX)
  const { book, language } = value
  if (!isBookSlug(book) || !position || !word || !definition || sentence === null) return null
  if (value.lemma !== undefined && !lemma) return null
  if (typeof language !== 'string' || language.length > LANGUAGE_MAX || !LANGUAGE.test(language)) return null
  return { book, term: word, position, sentence: sentence || null, lemma, language, definition }
}

export type WordChange = { delete: true } | { card: true }

export function parseWordChange(value: unknown): WordChange | null {
  if (!isObject(value)) return null
  if (only(value, ['delete']) && value.delete === true) return { delete: true }
  if (only(value, ['card']) && value.card === true) return { card: true }
  return null
}
