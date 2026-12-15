import { sentenceSpans } from '~/shared/read-aloud/sentences'

/** A word shown on its own, with the punctuation around it, where it is in the page's text, and how long it stays. */
export interface RsvpWord {
  start: number
  end: number
  text: string
  /** How many times a plain word's time it stays: longer at a sentence's end, a pause, or a long word. */
  weight: number
}

/** Where speed reading's pace is kept on this device, in words per minute. */
export const SPEED_READING_KEY = 'speed-reading-wpm'

const FIRST_PACE = 300
const PACE_STEP = 25
export const MIN_SPEED_PACE = 100
export const MAX_SPEED_PACE = 1000

const SENTENCE_END_WEIGHT = 2
const PAUSE_WEIGHT = 1.5
const LONG_WEIGHT = 1.3
/** A word longer than this many letters is long. */
const LONG_LETTERS = 8
/** A word ending in one of these comes before a pause. */
const PAUSE_MARK = /[,;:，、；：]\P{L}*$/u
/** Marks that hold two words together as one, as in "self-reliance" or "and/or". */
const JOINER = /[-‐‑/'’]$/u

const segmenters = new Map<string, Intl.Segmenter>()

/** The word segmenter for `lang`, or for the browser's language when it doesn't know `lang`. */
function wordSegmenter(lang: string): Intl.Segmenter {
  let found = segmenters.get(lang)
  if (!found) {
    try {
      found = new Intl.Segmenter(lang, { granularity: 'word' })
    } catch {
      found = new Intl.Segmenter(undefined, { granularity: 'word' })
    }
    segmenters.set(lang, found)
  }
  return found
}

/**
 * The page's words, by Intl.Segmenter in the book's language, so Chinese and Japanese split into words too. Marks
 * after a word stay on it ("thyself:", "string.”"); marks after a space go on the next word ("“iron"); words held
 * together by a hyphen, a slash or an apostrophe stay one word. Each is weighed for how long it shows.
 */
export function rsvpWords(text: string, lang: string): RsvpWord[] {
  const words: Omit<RsvpWord, 'weight'>[] = []
  /** Marks after a space, waiting for the word they open. */
  let opening: number | null = null
  for (const { segment, index, isWordLike } of wordSegmenter(lang).segment(text)) {
    if (/^\s+$/u.test(segment)) {
      opening = null
      continue
    }
    const last = words.at(-1)
    const touches = last !== undefined && last.end === index && opening === null
    if (!isWordLike) {
      if (touches) last.end = index + segment.length
      else opening ??= index
      continue
    }
    if (touches && JOINER.test(text.slice(last.start, last.end))) last.end = index + segment.length
    else words.push({ start: opening ?? index, end: index + segment.length, text: '' })
    opening = null
  }
  const sentenceEnds = sentenceSpans(text, lang).map(([, end]) => end)
  return words.map((word, i) => {
    const shown = text.slice(word.start, word.end)
    const next = words[i + 1]
    const endsSentence = next === undefined || sentenceEnds.some((end) => word.end <= end && next.start >= end)
    const letters = shown.match(/\p{L}/gu)?.length ?? 0
    let weight = 1
    if (endsSentence) weight = SENTENCE_END_WEIGHT
    else if (PAUSE_MARK.test(shown)) weight = PAUSE_WEIGHT
    else if (letters > LONG_LETTERS) weight = LONG_WEIGHT
    return { ...word, text: shown, weight }
  })
}

/**
 * The page's words and sentences, each block of the page read apart: `breaks` are the offsets where a block starts,
 * as the page's text runs one paragraph into the next with no space between.
 */
export function rsvpPage(
  text: string,
  lang: string,
  breaks: readonly number[],
): { words: RsvpWord[]; sentences: [number, number][] } {
  const cuts = [0, ...breaks.filter((at) => at > 0 && at < text.length), text.length]
  const words: RsvpWord[] = []
  const sentences: [number, number][] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const from = cuts[i] ?? 0
    const block = text.slice(from, cuts[i + 1])
    for (const word of rsvpWords(block, lang)) words.push({ ...word, start: word.start + from, end: word.end + from })
    for (const [start, end] of sentenceSpans(block, lang)) sentences.push([start + from, end + from])
  }
  return { words, sentences }
}

/** How long a word shows at `wpm` words a minute: a plain word's share of the minute, times its weight. */
export function wordMs(word: RsvpWord, wpm: number): number {
  return (60000 / wpm) * word.weight
}

/** The word holding `offset`, or the first after it, or the last one past the page's end; -1 with no words. */
export function wordIndexAt(words: readonly RsvpWord[], offset: number): number {
  const index = words.findIndex((word) => word.end > offset)
  return index >= 0 ? index : words.length - 1
}

/**
 * The first word of the sentence before (-1) or after (1) the one holding word `index`, clamped to the first and last
 * word.
 */
export function sentenceWord(
  words: readonly RsvpWord[],
  index: number,
  direction: 1 | -1,
  sentences: readonly [number, number][],
): number {
  const word = words[index]
  if (!word) return Math.max(0, Math.min(index, words.length - 1))
  const holding = sentences.findIndex(([start, end]) => word.start >= start && word.start < end)
  const target = sentences[holding + direction]
  if (holding < 0 || !target) return direction === 1 ? words.length - 1 : 0
  return Math.max(0, wordIndexAt(words, target[0]))
}

const withinPace = (wpm: number) => Math.min(MAX_SPEED_PACE, Math.max(MIN_SPEED_PACE, wpm))

/** Speed reading's pace: the one saved last, to a step of 25 within 100 and 1000, else 300. */
export function speedReadingPace(saved: string | null): number {
  const kept = saved ? Number(saved) : Number.NaN
  return Number.isFinite(kept) ? withinPace(Math.round(kept / PACE_STEP) * PACE_STEP) : FIRST_PACE
}

/** A pace a step of 25 slower or faster, within 100 and 1000. */
export function stepSpeedPace(wpm: number, direction: 1 | -1): number {
  return withinPace(wpm + direction * PACE_STEP)
}
