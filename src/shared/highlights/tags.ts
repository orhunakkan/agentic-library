import { codePointCount } from '../lib/code-point-count.ts'
import { compareCodeUnits } from '../lib/natural-order.ts'

/** The most tags one highlight can have. The table checks it too. */
export const MAX_TAGS = 10

/** The longest tag, in characters. */
export const TAG_MAX = 32

/** What a reader is told when `tagsFromText` refuses what they typed. */
export const TAG_ERROR = 'Tags are single words of up to 32 letters, numbers, hyphens or underscores, ten at most.'

/**
 * One word: a letter or digit in any script, then letters, digits, the combining marks many scripts spell words with
 * (Devanagari's vowel signs, the dot on a lower-cased "İ"), hyphens or underscores. A valid Obsidian tag.
 */
const TAG = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*$/u

/**
 * A number: digits alone, which Obsidian doesn't read as a tag (`#1984` isn't one, `#y1984` is), or digits with an
 * exponent, which the router reads from `?tag=1e5` as the number 100000, so the tag couldn't be filtered by.
 */
const NUMBER = /^(?:\p{N}+|[0-9]+e-?[0-9]+)$/u

/**
 * A tag as stored: trimmed, without one leading `#`, in NFC and lower case, so "#Stoicism" and "stoicism" are one tag.
 * Null when what's left isn't one word of 1 to `TAG_MAX` characters, or is a number.
 */
export function normaliseTag(text: string): string | null {
  const tag = text.trim().replace(/^#/, '').toLowerCase().normalize('NFC')
  return TAG.test(tag) && !NUMBER.test(tag) && codePointCount(tag) <= TAG_MAX ? tag : null
}

/**
 * A highlight's tags: every entry a tag, duplicates dropped with the first kept, at most `MAX_TAGS`. Null otherwise,
 * read only as far as the first bad entry or the tag past `MAX_TAGS`.
 */
export function parseTags(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const tags = new Set<string>()
  for (const entry of value) {
    const tag = typeof entry === 'string' ? normaliseTag(entry) : null
    if (tag === null) return null
    tags.add(tag)
    /** Stops at once, so a long list sent to it costs no more than eleven tags. */
    if (tags.size > MAX_TAGS) return null
  }
  return [...tags]
}

/** The tags typed in one field, split on whitespace and commas, then as `parseTags`. */
export function tagsFromText(text: string): string[] | null {
  return parseTags(text.split(/[\s,]+/).filter(Boolean))
}

/** A tag and how many highlights have it. */
export interface TagCount {
  tag: string
  count: number
}

/** The most tags offered as filters: more is a list to scroll, not a filter. */
export const MAX_TAGS_IN_USE = 50

/** The tags of `highlights`, most used first, then by name, at most `MAX_TAGS_IN_USE`, as `tagsInUse` orders them. */
export function countTags(highlights: readonly { tags: readonly string[] }[]): TagCount[] {
  const counts = new Map<string, number>()
  for (const highlight of highlights) for (const tag of highlight.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || compareCodeUnits(a.tag, b.tag))
    .slice(0, MAX_TAGS_IN_USE)
}
