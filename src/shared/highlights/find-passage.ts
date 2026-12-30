import { contextBounds } from './anchor.ts'
import type { BookPage } from './page-text.ts'

/** The most text either side of a passage that a caller may give, or is given back, in characters. */
export const MAX_CONTEXT = 200

/** The most places of a repeated passage answered, so the caller can pick one. */
export const MAX_MATCHES = 10

/** Where a passage is: a page of the book, and offsets in that page's own text. */
export interface PassagePlace {
  pageIndex: number
  start: number
  end: number
}

/** One place of a passage found more than once, with the book's text either side, up to `MAX_CONTEXT` of each. */
export type PassageMatch = PassagePlace & { before: string; after: string }

export type FoundPassage = { found: PassagePlace } | { none: true } | { many: PassageMatch[] }

export interface PassageContext {
  before?: string
  after?: string
}

/** What a copy of a book's words may lack or add: any whitespace, as two paragraphs meet with none, and soft hyphens. */
const DROPPED = /[\s\u00ad]+/g
const IS_DROPPED = /[\s\u00ad]/

/** Whether `folded` drops a code unit; printable ASCII, which is most of any book, is told without the pattern. */
function isDropped(text: string, i: number): boolean {
  const unit = text.charCodeAt(i)
  return (unit <= 0x20 || unit >= 0x7f) && IS_DROPPED.test(text.charAt(i))
}

/** Text as passages are compared: without what `DROPPED` names, and with one kind of quote and of dash. Case is kept. */
const folded = (text: string): string =>
  text
    .replace(DROPPED, '')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—]/g, '-')

/** For each code unit of `folded(text)`, its offset in `text`: every folded character is one code unit either way. */
function offsetsOf(text: string): number[] {
  const offsets: number[] = []
  for (let i = 0; i < text.length; i++) if (!isDropped(text, i)) offsets.push(i)
  return offsets
}

/**
 * Finds where `needle` starts in a text, overlapping places included, until `visit` answers true: each character of the
 * text is read once (Knuth–Morris–Pratt). `indexOf` from each place to the next takes the text's length times the
 * needle's over a book of one repeated letter, which would hold the server up for seconds.
 */
function searchFor(needle: string): (text: string, visit: (at: number) => boolean) => void {
  /** For each length of `needle` matched, less one, how much is still matched when the next character isn't the one. */
  const kept: number[] = [0]
  const next = (matched: number, unit: number): number => {
    let length = matched
    while (length > 0 && needle.charCodeAt(length) !== unit) length = kept[length - 1] as number
    return needle.charCodeAt(length) === unit ? length + 1 : 0
  }
  for (let i = 1; i < needle.length; i++) kept.push(next(kept[i - 1] as number, needle.charCodeAt(i)))
  return (text, visit) => {
    let matched = 0
    for (let i = 0; i < text.length; i++) {
      matched = next(matched, text.charCodeAt(i))
      if (matched < needle.length) continue
      if (visit(i - needle.length + 1)) return
      matched = kept[matched - 1] as number
    }
  }
}

/** The text either side of a place on its page, as it is given back to a caller. */
function surroundings(text: string, { start, end }: PassagePlace): { before: string; after: string } {
  const { from, to } = contextBounds(text, start, end, MAX_CONTEXT)
  return { before: text.slice(from, start), after: text.slice(end, to) }
}

interface PassageQuery {
  beforeLength: number
  needleLength: number
  wholeLength: number
  bothSides: boolean
  search: (text: string, visit: (at: number) => boolean) => void
}

interface PassageHits {
  matches: PassagePlace[]
  exact: PassagePlace[]
}

/** Whether no place further on can change the answer: there are enough to show, and one of them can't be picked. */
const isSettled = (hits: PassageHits, bothSides: boolean): boolean =>
  hits.matches.length >= MAX_MATCHES && (!bothSides || hits.exact.length > 1)

/** The context is all of what is around the passage when the characters beyond it are out of reach. */
function coversWholeSurroundings(
  pageText: string,
  offsets: readonly number[],
  at: number,
  wholeLength: number,
  place: PassagePlace,
): boolean {
  const { from, to } = contextBounds(pageText, place.start, place.end, MAX_CONTEXT)
  return (offsets[at - 1] ?? -1) < from && (offsets[at + wholeLength] ?? to) >= to
}

function scanPage(page: BookPage, pageIndex: number, query: PassageQuery, hits: PassageHits): void {
  let offsets: number[] | undefined
  query.search(folded(page.text), (at) => {
    offsets ??= offsetsOf(page.text)
    const first = at + query.beforeLength
    const start = offsets[first] as number
    /** With more text in reach just before it, the context isn't all of what is there: most places end here. */
    const reachesBack = query.bothSides && start - (offsets[at - 1] ?? Number.NEGATIVE_INFINITY) >= MAX_CONTEXT
    if (!reachesBack && hits.matches.length >= MAX_MATCHES) return isSettled(hits, query.bothSides)
    const place: PassagePlace = { pageIndex, start, end: (offsets[first + query.needleLength - 1] as number) + 1 }
    if (hits.matches.length < MAX_MATCHES) hits.matches.push(place)
    if (reachesBack && coversWholeSurroundings(page.text, offsets, at, query.wholeLength, place)) hits.exact.push(place)
    return isSettled(hits, query.bothSides)
  })
}

/**
 * Finds a passage by its words, for a caller that has no offsets: compared as `folded` text, and answered as offsets in
 * the page's own text. `before` and `after` must sit directly against it. A passage is on one page of the book, as every
 * highlight is.
 *
 * Found more than once, it is every place, up to `MAX_MATCHES`, and never a guess. Giving back one match's `before` and
 * `after` picks that match, even when they also sit against another with more text around it: a place whose whole
 * surroundings they are comes first.
 */
export function findPassage(pages: readonly BookPage[], text: string, context: PassageContext): FoundPassage {
  const needle = folded(text)
  if (!needle) return { none: true }
  const before = folded(context.before ?? '')
  const after = folded(context.after ?? '')
  const whole = before + needle + after
  /** Only a caller who gave both sides can have described the whole of what is around a place. */
  const bothSides = context.before !== undefined && context.after !== undefined
  const query: PassageQuery = {
    beforeLength: before.length,
    needleLength: needle.length,
    wholeLength: whole.length,
    bothSides,
    search: searchFor(whole),
  }
  const hits: PassageHits = { matches: [], exact: [] }
  for (const [pageIndex, page] of pages.entries()) {
    if (isSettled(hits, bothSides)) break
    scanPage(page, pageIndex, query, hits)
  }
  if (hits.matches.length === 1 && hits.matches[0]) return { found: hits.matches[0] }
  if (hits.exact.length === 1 && hits.exact[0]) return { found: hits.exact[0] }
  if (!hits.matches.length) return { none: true }
  return {
    many: hits.matches.map((place) => ({ ...place, ...surroundings(pages[place.pageIndex]?.text ?? '', place) })),
  }
}
