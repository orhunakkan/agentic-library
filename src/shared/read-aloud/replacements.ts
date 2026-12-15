import type { SayGap } from './alignment.ts'

/** A word or phrase a reader wants read aloud as `say` instead, or passed over when `say` is empty. */
export interface SpeechReplacement {
  phrase: string
  say: string
}

/** One as the Pronunciation page lists it. */
export interface SpeechReplacementView extends SpeechReplacement {
  id: string
}

/** How many a reader may keep. */
export const MAX_REPLACEMENTS = 200

/** The most characters of a phrase, and of what is said for it. */
export const REPLACEMENT_MAX = 100

/** The one pattern, and each phrase's `say` by its key: see `keyOf`. */
export interface CompiledReplacements {
  pattern: RegExp
  says: ReadonlyMap<string, string>
}

const singleSpaced = (text: string) => text.replace(/\s+/g, ' ')

/** A Turkish "İ" in lower case: two characters, "i" and a dot above. */
const DOTTED_I = 'i\u0307'

/**
 * The form two spellings of a phrase share: lower case, with "İ" as a plain "i", single spaces, and straight
 * apostrophes, as readers type.
 */
const keyOf = (phrase: string) => singleSpaced(phrase.toLowerCase()).replaceAll(DOTTED_I, 'i').replaceAll('’', "'")

const escaped = (phrase: string) => phrase.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)

/** A character that keeps a match beside it from being a whole word: a letter, its accent, or a digit. */
const WORD = String.raw`[\p{L}\p{M}\p{N}]`

/**
 * The list as one case-insensitive pattern of whole words, the longest phrase first, its characters taken literally. A
 * space in a phrase matches any run of them, a line break included, and an apostrophe matches a curly one. Null for
 * an empty list.
 */
export function compileReplacements(list: readonly SpeechReplacement[]): CompiledReplacements | null {
  if (!list.length) return null
  const says = new Map(list.map(({ phrase, say }) => [keyOf(phrase), say]))
  const phrases = [...says.keys()]
    .toSorted((a, b) => b.length - a.length)
    .map((phrase) =>
      escaped(phrase).replaceAll('i', `(?:${DOTTED_I}|İ|i)`).replaceAll(' ', String.raw`\s+`).replaceAll("'", "['’]"),
    )
  return { pattern: new RegExp(`(?<!${WORD})(?:${phrases.join('|')})(?!${WORD})`, 'giu'), says }
}

/** Stands for the text of a gap while words are looked for: no phrase holds it, and it ends the word before it. */
const TAKEN = '\0'

/**
 * Each match in `text` from `start` to `end` as a gap said as its `say`. The text of `taken`, the citations and
 * formulas already there, is never part of a match, and a word right before one is still whole.
 */
export function replacementGaps(
  text: string,
  start: number,
  end: number,
  rules: CompiledReplacements,
  taken: readonly SayGap[],
): SayGap[] {
  let stretch = text.slice(start, end)
  for (const gap of taken) {
    const from = Math.max(gap.start - start, 0)
    const to = Math.min(gap.end - start, stretch.length)
    if (to > from) stretch = stretch.slice(0, from) + TAKEN.repeat(to - from) + stretch.slice(to)
  }
  const gaps: SayGap[] = []
  for (const match of stretch.matchAll(rules.pattern)) {
    const say = rules.says.get(keyOf(match[0]))
    if (say === undefined) continue
    const at = start + match.index
    gaps.push({ start: at, end: at + match[0].length, say, inWord: true })
  }
  return gaps
}

/** A plain string, such as a chapter's intro or an answer read aloud, with the reader's replacements said. */
export function replaceSpoken(text: string, rules: CompiledReplacements | null): string {
  if (!rules) return text
  return singleSpaced(text.replace(rules.pattern, (match) => rules.says.get(keyOf(match)) ?? match)).trim()
}
