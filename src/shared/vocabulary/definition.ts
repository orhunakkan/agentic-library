import { codePointCount } from '../lib/code-point-count.ts'
import type { DictionaryEntry } from '../lookup/contract.ts'
import { DEFINITION_MAX } from './limits.ts'

/** The first `max` characters of `text`, the last one an ellipsis when it had to be cut. */
function cut(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

/**
 * A dictionary entry as one line of text to keep with a saved word: the first sense's part of speech and first
 * definition, then each next definition and sense in order while the whole fits in 500 characters, as in
 * `Adjective: Feeling pride.; Arrogant. · Verb: To swell.`.
 */
export function definitionText(entry: DictionaryEntry): string {
  const pieces = entry.senses.flatMap((sense) =>
    sense.definitions.map((definition, i) =>
      i === 0
        ? { joint: ' · ', text: `${sense.partOfSpeech}: ${definition.text}` }
        : { joint: '; ', text: definition.text },
    ),
  )
  const [first, ...rest] = pieces
  if (!first) return ''
  let text = cut(first.text, DEFINITION_MAX)
  for (const piece of rest) {
    const next = `${text}${piece.joint}${piece.text}`
    if (codePointCount(next) > DEFINITION_MAX) break
    text = next
  }
  return text
}

/** The first lemma the entry's definitions name, such as "pride" for an inflected form; null when none differs from the term. */
export function entryLemma(entry: DictionaryEntry): string | null {
  const term = entry.term.toLowerCase()
  for (const sense of entry.senses)
    for (const definition of sense.definitions)
      if (definition.lemma && definition.lemma.toLowerCase() !== term) return definition.lemma
  return null
}
