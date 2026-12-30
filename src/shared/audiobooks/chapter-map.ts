import { PART_MS } from './limits'

/**
 * Which ebook chapter each audio chapter is read in. Entry `i` is the text chapter's index (its
 * `user_book_chapters.position`) for audio chapter `i + 1`, or null when the audio chapter isn't in the ebook.
 */
export type ChapterMap = (number | null)[]

/** Audio chapters that are never in the ebook, when they come before the first match or after the last. */
const CREDITS = new Set([
  'opening credits',
  'end credits',
  'closing credits',
  'credits',
  'introduction by the narrator',
  'about this recording',
])

const UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const ROMAN = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/
const ROMAN_VALUES: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }
/** Words a chapter number follows, and the kind of division each names. */
const PREFIXES: Record<string, 'chapter' | 'part'> = { chapter: 'chapter', part: 'part', book: 'part' }

function romanValue(token: string): number | null {
  if (!token || !ROMAN.test(token)) return null
  let total = 0
  for (let i = 0; i < token.length; i++) {
    const here = ROMAN_VALUES[token[i] ?? ''] ?? 0
    const next = ROMAN_VALUES[token[i + 1] ?? ''] ?? 0
    total += here < next ? -here : here
  }
  return total
}

/** A number word's value when it is one of `words` from `from`, as "five" is 5 in UNITS; else -1. */
const valueIn = (words: readonly string[], token: string | undefined, from: number) => {
  const value = words.indexOf(token ?? '')
  return value >= from ? value : -1
}

/**
 * Reads one number written in words from `start`: "five", "twenty one", "one hundred and two". Words that don't make
 * one number together, such as "one two" or "five one", are read one at a time. Its value and length, or null.
 */
function wordsValue(tokens: readonly string[], start: number): { value: number; length: number } | null {
  let value = 0
  let i = start
  const hundreds = valueIn(UNITS, tokens[i], 1)
  if (hundreds > 0 && tokens[i + 1] === 'hundred') {
    value = hundreds * 100
    i += 2
    const next = tokens[i + 1]
    if (tokens[i] === 'and' && (valueIn(UNITS, next, 1) > 0 || valueIn(TENS, next, 2) > 0)) i++
  }
  const tens = valueIn(TENS, tokens[i], 2)
  const unit = valueIn(UNITS, tokens[i], 0)
  if (tens > 0) {
    value += tens * 10
    i++
    const after = valueIn(UNITS, tokens[i], 1)
    if (after > 0 && after < 10) {
      value += after
      i++
    }
  } else if (unit >= 0) {
    value += unit
    i++
  }
  return i > start ? { value, length: i - start } : null
}

/** Number words, roman numerals and digits as plain digits, each run of number words as one token. */
function numbersAsDigits(tokens: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i] ?? ''
    const words = wordsValue(tokens, i)
    if (words) {
      out.push(String(words.value))
      i += words.length
      continue
    }
    const roman = romanValue(token)
    if (/^\d+$/.test(token)) out.push(String(Number(token)))
    else if (roman !== null) out.push(String(roman))
    else out.push(token)
    i++
  }
  return out
}

interface ParsedTitle {
  /** What the number counts: a chapter, a part, or a bare leading number such as a track's. */
  kind: 'chapter' | 'part' | 'bare' | null
  number: number | null
  /** The title without its number or the word before it, normalised. */
  name: string
}

const isDigits = (token: string | undefined) => token !== undefined && /^\d+$/.test(token)

/**
 * A title as matching compares it: lower case, no accents or punctuation, numbers as digits, and a leading
 * "chapter", "part" or "book" with its number taken off as the chapter number. A leading number on its own, such as
 * an MP3's track number, counts only when it is in digits, set off by punctuation, or the whole title, so "One Fine
 * Day" stays a name.
 */
function parseTitle(title: string): ParsedTitle {
  const folded = title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').trim()
  const leadSetOff = /^\d/.test(folded) || /^[\p{L}\d]+\s*(?:[\p{P}\p{S}]|$)/u.test(folded)
  /** Numbers are read within each stretch between punctuation, so "Five: One Last Time" isn't six; "twenty-one" is one. */
  const tokens = folded
    .replace(/(\p{L})-(?=\p{L})/gu, '$1 ')
    .split(/[\p{P}\p{S}]+/u)
    .flatMap((stretch) => numbersAsDigits(stretch.split(/\s+/).filter(Boolean)))
  const prefixed = (at: number): ParsedTitle | null => {
    const kind = PREFIXES[tokens[at] ?? '']
    return kind && isDigits(tokens[at + 1])
      ? { kind, number: Number(tokens[at + 1]), name: tokens.slice(at + 2).join(' ') }
      : null
  }
  const fromPrefix = prefixed(0)
  if (fromPrefix) return fromPrefix
  /** A lone leading word read as a number only when set off: "I Am Legend" keeps its "i". */
  const leadIsNumber = isDigits(tokens[0]) && (leadSetOff || tokens.length === 1)
  if (leadIsNumber) {
    const afterTrack = prefixed(1)
    if (afterTrack) return afterTrack
    /** A run of number words is one token, so the rest starts after however many words it took. */
    return { kind: 'bare', number: Number(tokens[0]), name: tokens.slice(1).join(' ') }
  }
  return { kind: null, number: null, name: tokens.join(' ') }
}

/** Whether two chapter numbers count the same thing: a part never matches a chapter or a track. */
function sameDivision(a: ParsedTitle['kind'], b: ParsedTitle['kind']): boolean {
  if (a === null || b === null) return false
  return a === 'part' || b === 'part' ? a === b : true
}

const isCredit = (title: ParsedTitle) => (title.kind === null || title.kind === 'bare') && CREDITS.has(title.name)

/** True for the hour-long "Part 1…n" an audiobook gets when its file has no chapter marks. */
function isHourParts(audio: readonly { title: string; durationMs: number }[]): boolean {
  return (
    audio.length > 0 &&
    audio.every(
      (chapter, i) => chapter.title === `Part ${i + 1}` && (i === audio.length - 1 || chapter.durationMs === PART_MS),
    )
  )
}

/**
 * The text chapter each audio chapter's title matches, or null: the same name, or the same chapter number. A match on
 * both is preferred, then on the name, then on the number; among equals, the first at or after the previous match.
 */
function titleMatches(audio: readonly ParsedTitle[], text: readonly ParsedTitle[]): (number | null)[] {
  let previous = 0
  return audio.map((chapter) => {
    if (isCredit(chapter)) return null
    let bestScore = 0
    let bestIndex: number | null = null
    for (let index = 0; index < text.length; index++) {
      const candidate = text[index] as ParsedTitle
      const name = chapter.name !== '' && chapter.name === candidate.name
      const number =
        chapter.number !== null && chapter.number === candidate.number && sameDivision(chapter.kind, candidate.kind)
      const score = (name ? 2 : 0) + (number ? 1 : 0)
      const laterTie = score === bestScore && bestIndex !== null && bestIndex < previous && index >= previous
      if (score > bestScore || (score > 0 && laterTie)) {
        bestScore = score
        bestIndex = index
      }
    }
    if (bestIndex !== null) previous = bestIndex
    return bestIndex
  })
}

/** The longest run of matches whose text indexes never go down, as [audio index, text index] pairs. */
function longestRun(matches: readonly (number | null)[]): [number, number][] {
  const found = matches.flatMap((textIndex, audioIndex) =>
    textIndex === null ? [] : [[audioIndex, textIndex] as [number, number]],
  )
  const length = found.map(() => 1)
  const before = found.map(() => -1)
  for (let i = 0; i < found.length; i++) {
    for (let j = 0; j < i; j++) {
      if ((found[j]?.[1] ?? 0) <= (found[i]?.[1] ?? 0) && (length[j] ?? 0) + 1 > (length[i] ?? 0)) {
        length[i] = (length[j] ?? 0) + 1
        before[i] = j
      }
    }
  }
  let end = -1
  for (let i = 0; i < found.length; i++) if (end < 0 || (length[i] ?? 0) > (length[end] ?? 0)) end = i
  const run: [number, number][] = []
  for (let i = end; i >= 0; i = before[i] ?? -1) {
    const pair = found[i]
    if (pair) run.unshift(pair)
  }
  return run
}

/** Running totals from 0: where each item starts, then the end. */
function starts(sizes: readonly number[]): number[] {
  const out = [0]
  for (const size of sizes) out.push((out.at(-1) ?? 0) + size)
  return out
}

/** The audio chapters' titles as matching reads them, and the matches by title, as [audio index, text index] pairs. */
function titleAnchors(
  audio: readonly { title: string; durationMs: number }[],
  text: readonly { title: string }[],
): { parsedAudio: ParsedTitle[]; anchors: [number, number][] } {
  const parsedAudio = isHourParts(audio)
    ? audio.map((): ParsedTitle => ({ kind: null, number: null, name: '' }))
    : audio.map((chapter) => parseTitle(chapter.title))
  const parsedText = text.map((chapter) => parseTitle(chapter.title))
  return { parsedAudio, anchors: longestRun(titleMatches(parsedAudio, parsedText)) }
}

interface InterpolationInput {
  audio: readonly { durationMs: number }[]
  text: readonly { pageCount: number }[]
  anchors: readonly [number, number][]
  isCreditChapter: (index: number) => boolean
  unmapped: readonly number[]
  map: ChapterMap
}

function interpolateRemaining({ audio, text, anchors, isCreditChapter, unmapped, map }: InterpolationInput): void {
  const audioAt = starts(audio.map((chapter, i) => (isCreditChapter(i) ? 0 : Math.max(0, chapter.durationMs))))
  const pageAt = starts(text.map((chapter) => Math.max(1, chapter.pageCount)))
  const end = {
    audioIndex: audio.length,
    textIndex: text.length - 1,
    time: audioAt.at(-1) ?? 0,
    page: pageAt.at(-1) ?? 0,
  }
  const bounds = [
    { audioIndex: -1, textIndex: 0, time: 0, page: 0 },
    ...anchors.map(([audioIndex, textIndex]) => ({
      audioIndex,
      textIndex,
      time: audioAt[audioIndex] ?? 0,
      page: pageAt[textIndex] ?? 0,
    })),
    end,
  ]
  for (const audioIndex of unmapped) {
    const after = bounds.findIndex((bound) => bound.audioIndex > audioIndex)
    const from = bounds[after - 1] ?? bounds[0]
    const to = bounds[after] ?? end
    if (!from) continue
    const middle = (audioAt[audioIndex] ?? 0) + Math.max(0, audio[audioIndex]?.durationMs ?? 0) / 2
    const span = to.time - from.time
    const share = span > 0 ? Math.min(1, Math.max(0, (middle - from.time) / span)) : 0
    const page = from.page + share * (to.page - from.page)
    let textIndex = from.textIndex
    while (textIndex < to.textIndex && (pageAt[textIndex + 1] ?? Number.POSITIVE_INFINITY) <= page) textIndex++
    map[audioIndex] = textIndex
  }
}

/**
 * Matches a paired audiobook's chapters to its ebook's. Titles that match are anchors, kept only in the longest run
 * that never goes back in the ebook. Credits outside the anchors map to nothing. Every other audio chapter gets the
 * text chapter at the same share of the way between the anchors around it (or the ends), by duration on the audio
 * side and by page count on the text side, taken at the audio chapter's midpoint. With no anchors and as many audio
 * chapters left as text chapters, they map one to one.
 */
export function autoMap(
  audio: readonly { title: string; durationMs: number }[],
  text: readonly { title: string; pageCount: number }[],
): ChapterMap {
  const map: ChapterMap = audio.map(() => null)
  if (!text.length) return map
  const { parsedAudio, anchors } = titleAnchors(audio, text)
  const firstAnchor = anchors[0]?.[0] ?? audio.length
  const lastAnchor = anchors.at(-1)?.[0] ?? -1
  const isCreditChapter = (index: number) =>
    (index < firstAnchor || index > lastAnchor) && isCredit(parsedAudio[index] as ParsedTitle)
  for (const [audioIndex, textIndex] of anchors) map[audioIndex] = textIndex

  const unmapped = audio.flatMap((_, i) => (isCreditChapter(i) || map[i] !== null ? [] : [i]))
  if (!anchors.length && unmapped.length === text.length) {
    unmapped.forEach((audioIndex, i) => {
      map[audioIndex] = i
    })
    return map
  }

  interpolateRemaining({ audio, text, anchors, isCreditChapter, unmapped, map })
  return map
}

/** What an ebook ends with that a narrator doesn't read, by the words its title begins or ends with. */
const BACK_MATTER =
  /^(notes?|endnotes?|index|references|glossary|copyright|acknowledge?ments?|about the (author|publisher)|also by)\b|\b(bibliography|endnotes|sources)$/

/**
 * Where an ebook's last chapters that aren't read aloud begin, such as its notes and index; past the last chapter when
 * it has none. Its first chapter is never one, as something is read.
 */
export function backMatterFrom(text: readonly { title: string }[]): number {
  let from = text.length
  while (from > 1 && BACK_MATTER.test(parseTitle(text[from - 1]?.title ?? '').name)) from--
  return from
}

/**
 * Which of a stored map's matches say that an audio chapter reads that ebook chapter: those of the same title, and
 * those the reader chose themselves, which are the ones `autoMap` wouldn't have made. Its others only say what is being
 * read halfway through, shared out by length, and so do all of them for an audiobook cut into hours. A map made from
 * sentence times differs from `autoMap`'s too, naming where most of a chapter is, so "the reader's own" may be wrong:
 * `titlesOnly` leaves those out.
 */
export function sureMatches(
  audio: readonly { title: string; durationMs: number }[],
  text: readonly { title: string; pageCount: number }[],
  map: ChapterMap,
  titlesOnly = false,
): boolean[] {
  if (isHourParts(audio)) return map.map(() => false)
  const titled = new Map(titleAnchors(audio, text).anchors)
  const guessed = autoMap(audio, text)
  return map.map(
    (chapter, i) => chapter !== null && (titled.get(i) === chapter || (!titlesOnly && guessed[i] !== chapter)),
  )
}

/** A stored or posted map: one entry per audio chapter, each null or a text chapter index; null when it isn't. */
export function parseChapterMap(value: unknown, audioCount: number, textCount: number): ChapterMap | null {
  if (!Array.isArray(value) || value.length !== audioCount) return null
  const ok = value.every((entry) => entry === null || (Number.isInteger(entry) && entry >= 0 && entry < textCount))
  return ok ? (value as ChapterMap) : null
}

/** The text chapter an audio chapter position, from 1, is read in, or null. */
export function textFor(map: ChapterMap, audioPosition: number): number | null {
  return map[audioPosition - 1] ?? null
}
