import { codePointCount } from '../lib/code-point-count.ts'

/** The most tags one highlight can have. The table checks it too. */
export const MAX_TAGS = 10

/** The longest tag, in characters. */
export const TAG_MAX = 32

/**
 * One word: a letter or digit in any script, then letters, digits, the combining marks many scripts spell words with
 * (Devanagari's vowel signs, the dot on a lower-cased "İ"), hyphens or underscores. A valid Obsidian tag.
 */
const TAG = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*$/u

/** Digits alone, which Obsidian doesn't read as a tag: `#1984` isn't one, `#y1984` is. */
const DIGITS = /^\p{N}+$/u

/**
 * A tag as stored: trimmed, without one leading `#`, in NFC and lower case, so "#Stoicism" and "stoicism" are one tag.
 * Null when what's left isn't one word of 1 to `TAG_MAX` characters, or is digits alone.
 */
export function normaliseTag(text: string): string | null {
  const tag = text.trim().replace(/^#/, '').toLowerCase().normalize('NFC')
  return TAG.test(tag) && !DIGITS.test(tag) && codePointCount(tag) <= TAG_MAX ? tag : null
}

/** A highlight's tags: every entry a tag, duplicates dropped with the first kept, at most `MAX_TAGS`. Null otherwise. */
export function parseTags(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const tags: string[] = []
  for (const entry of value) {
    const tag = typeof entry === 'string' ? normaliseTag(entry) : null
    if (tag === null) return null
    if (!tags.includes(tag)) tags.push(tag)
  }
  return tags.length <= MAX_TAGS ? tags : null
}

/** The tags typed in one field, split on whitespace and commas, then as `parseTags`. */
export function tagsFromText(text: string): string[] | null {
  return parseTags(text.split(/[\s,]+/).filter(Boolean))
}
