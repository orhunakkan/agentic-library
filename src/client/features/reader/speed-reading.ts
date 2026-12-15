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
const PAUSE_MARK = /[,;:，、；：—–]\P{L}*$/u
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

/** A word's place in the text, before it is weighed. */
type WordSpan = Pick<RsvpWord, 'start' | 'end'>

/** Marks that open what follows, so they start a word even when they touch the one before: brackets and quotes. */
const OPENING = /^[\p{Ps}\p{Pi}]+$/u

/**
 * The words of `text`, by Intl.Segmenter in the book's language, so Chinese and Japanese split into words too. Marks
 * after a word stay on it ("thyself:", "string.”"); marks after a space, and opening brackets and quotes, go on the
 * next word ("“iron", "「こんにちは」"); a mark between spaces, as a spaced dash, stays on the word before; words held
 * together by a hyphen, a slash or an apostrophe stay one word.
 */
function segmentWords(text: string, lang: string): WordSpan[] {
  const words: WordSpan[] = []
  /** Marks waiting for the word they open: where they start and end. */
  const waiting: { marks: WordSpan | null } = { marks: null }
  /** A run of marks with spaces on both sides goes on the word before it. */
  const settleMarks = () => {
    const last = words.at(-1)
    if (waiting.marks && last) last.end = waiting.marks.end
    waiting.marks = null
  }
  for (const { segment, index, isWordLike } of wordSegmenter(lang).segment(text)) {
    const end = index + segment.length
    if (/^\s+$/u.test(segment)) {
      settleMarks()
      continue
    }
    const last = words.at(-1)
    const opensAt = waiting.marks?.start ?? null
    const touches = last !== undefined && last.end === index && opensAt === null
    if (!isWordLike) {
      if (touches && !OPENING.test(segment)) last.end = end
      else waiting.marks = { start: opensAt ?? index, end }
      continue
    }
    if (touches && JOINER.test(text.slice(last.start, last.end))) last.end = end
    else words.push({ start: opensAt ?? index, end })
    waiting.marks = null
  }
  settleMarks()
  return words
}

/** The words with their text, each weighed for how long it shows, given where the text's sentences end. */
function weigh(words: readonly WordSpan[], text: string, sentenceEnds: readonly number[]): RsvpWord[] {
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

/** The words of `text` (see segmentWords), each weighed for how long it shows. */
export function rsvpWords(text: string, lang: string): RsvpWord[] {
  const sentenceEnds = sentenceSpans(text, lang).map(([, end]) => end)
  return weigh(segmentWords(text, lang), text, sentenceEnds)
}

/** `text` cut at `cuts`, as [start, end] pairs covering it all. */
function pieces(text: string, cuts: readonly number[], from = 0, to = text.length): [number, number][] {
  const inside = [...new Set(cuts)].filter((at) => at > from && at < to).sort((a, b) => a - b)
  const edges = [from, ...inside, to]
  return edges.slice(0, -1).map((start, i) => [start, edges[i + 1] ?? to])
}

/**
 * The page's words and sentences, each block of the page read apart. `breaks` are the offsets where a block or a line
 * starts, which ends a sentence, as the page's text runs one paragraph into the next with no space between.
 * `wordBreaks` are offsets that only part two words, as before and after a footnote's marker.
 */
export function rsvpPage(
  text: string,
  lang: string,
  breaks: readonly number[],
  wordBreaks: readonly number[] = [],
): { words: RsvpWord[]; sentences: [number, number][] } {
  const words: RsvpWord[] = []
  const sentences: [number, number][] = []
  for (const [from, to] of pieces(text, breaks)) {
    const block = text.slice(from, to)
    const blockSentences = sentenceSpans(block, lang).map(([start, end]): [number, number] => [
      start + from,
      end + from,
    ])
    sentences.push(...blockSentences)
    const spans = pieces(text, wordBreaks, from, to).flatMap(([start, end]) =>
      segmentWords(text.slice(start, end), lang).map((word) => ({ start: word.start + start, end: word.end + start })),
    )
    words.push(
      ...weigh(
        spans,
        text,
        blockSentences.map(([, end]) => end),
      ),
    )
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
