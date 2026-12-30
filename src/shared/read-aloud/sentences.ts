import { gapSaid, type SayGap } from './alignment.ts'
import { type CompiledReplacements, replacementGaps, replaceSpoken } from './replacements.ts'
import type { SpeechBlock, SpeechChapter, SpeechPageText } from './speech-text.ts'

export const MAX_UTTERANCE = 200

export const CODE_SAY = 'Code example.'

export interface Utterance {
  start: number
  end: number
  say: string
  kind: Exclude<SpeechBlock['kind'], 'skip' | 'math'>
  /** The markers, formulas and replaced words inside the span, said as `say` instead of their text; see sayMap. */
  gaps?: SayGap[]
}

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'st',
  'jr',
  'sr',
  'vs',
  'etc',
  'cf',
  'fig',
  'vol',
  'ch',
  'p',
  'pp',
])

/** Whether there is a letter or a digit to say. */
export const hasWord = (text: string) => /[\p{L}\p{N}]/u.test(text)

const segmenters = new Map<string, Intl.Segmenter>()

function segmenter(lang: string): Intl.Segmenter | null {
  if (typeof Intl.Segmenter !== 'function') return null
  let found = segmenters.get(lang)
  if (!found) {
    try {
      found = new Intl.Segmenter(lang, { granularity: 'sentence' })
    } catch {
      found = new Intl.Segmenter(undefined, { granularity: 'sentence' })
    }
    segmenters.set(lang, found)
  }
  return found
}

export function fallbackSentences(text: string): [number, number][] {
  const out: [number, number][] = []
  let start = 0
  for (const m of text.matchAll(/[.!?]+["'”’)\]]*\s+/g)) {
    const end = m.index + m[0].length
    out.push([start, end])
    start = end
  }
  if (start < text.length) out.push([start, text.length])
  return out
}

function rawSentences(text: string, lang: string, useIntl: boolean): [number, number][] {
  const seg = useIntl ? segmenter(lang) : null
  if (!seg) return fallbackSentences(text)
  return [...seg.segment(text)].map((s) => [s.index, s.index + s.segment.length])
}

function joinsNext(piece: string, next: string): boolean {
  const word = /([\p{L}]+)\.\s*$/u.exec(piece)?.[1]
  if (word && ABBREVIATIONS.has(word.toLowerCase())) return true
  const first = /\p{L}/u.exec(next)?.[0]
  const lead = next.slice(0, next.search(/\p{L}/u))
  return first !== undefined && /^[\s"'“”‘’([]*$/.test(lead) && first !== first.toUpperCase()
}

export function sentenceSpans(text: string, lang: string, options: { intl?: boolean } = {}): [number, number][] {
  const raw = rawSentences(text, lang, options.intl ?? true)
  const out: [number, number][] = []
  for (const span of raw) {
    const last = out.at(-1)
    if (last && joinsNext(text.slice(last[0], last[1]), text.slice(span[0], span[1]))) last[1] = span[1]
    else out.push([span[0], span[1]])
  }
  return out
}

function trimRightOffset(text: string, from: number, to: number): number {
  let pieceEnd = to
  while (pieceEnd > from && /\s/.test(text[pieceEnd - 1] ?? '')) pieceEnd--
  return pieceEnd
}

function bestCutOffset(window: string, max: number): number {
  const punct = Math.max(...[',', ';', ':', '—'].map((mark) => window.lastIndexOf(mark))) + 1
  if (punct > 0) return punct
  const space = window.lastIndexOf(' ')
  if (space > 0) return space
  return /[\uD800-\uDBFF]/.test(window[max - 1] ?? '') ? max - 1 : max
}

export function cutLong(text: string, start: number, end: number, max = MAX_UTTERANCE): [number, number][] {
  const out: [number, number][] = []
  let pieceStart = start
  const last = trimRightOffset(text, pieceStart, end)
  while (pieceStart < last) {
    while (pieceStart < last && /\s/.test(text[pieceStart] ?? '')) pieceStart++
    if (last - pieceStart <= max) {
      out.push([pieceStart, last])
      break
    }
    const cut = bestCutOffset(text.slice(pieceStart, pieceStart + max), max)
    const pieceEnd = trimRightOffset(text, pieceStart, pieceStart + cut)
    out.push([pieceStart, pieceEnd])
    pieceStart += cut
  }
  return out
}

/** Runs of whitespace become one space, and the ends are trimmed. */
export const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * A run of blocks read as one: a block and those that join it across markers and formulas. `gaps` holds the markers,
 * said as nothing, and the formulas, said as their `say`.
 */
interface Reading {
  start: number
  end: number
  /** The kind of the text in the reading, null while it holds only markers and formulas. */
  kind: 'text' | 'heading' | null
  gaps: SayGap[]
}

/** Groups a page's text and heading blocks with the blocks that join them; a code block stands alone. */
function readings(blocks: readonly SpeechBlock[]): (Reading | SpeechBlock)[] {
  const out: (Reading | SpeechBlock)[] = []
  let reading: Reading | null = null
  for (const block of blocks) {
    if (block.kind === 'code') {
      out.push(block)
      reading = null
      continue
    }
    const kind = block.kind === 'skip' || block.kind === 'math' ? null : block.kind
    if (reading && block.joins && (kind === null || reading.kind === null || reading.kind === kind)) {
      reading.end = block.end
      reading.kind ??= kind
    } else {
      reading = { start: block.start, end: block.end, kind, gaps: [] }
      out.push(reading)
    }
    if (block.kind === 'skip') reading.gaps.push({ start: block.start, end: block.end, say: '' })
    if (block.kind === 'math') reading.gaps.push({ start: block.start, end: block.end, say: block.say ?? '' })
  }
  return out
}

export interface UtteranceOptions {
  intl?: boolean
  /** The reader's replacements, compiled once for a chapter. */
  replacements?: CompiledReplacements | null
}

/**
 * What is said for `text` from `start` to `end`: that text, with each gap said as its `say` where the gap starts in
 * that stretch. The gaps are in order.
 */
function spoken(text: string, start: number, end: number, gaps: readonly SayGap[]): string {
  let out = ''
  let at = start
  for (const gap of gaps) {
    if (gap.end <= at || gap.start >= end) continue
    out += text.slice(at, Math.max(at, gap.start)) + gapSaid(gap, start)
    at = Math.min(end, gap.end)
  }
  return collapse(out + text.slice(at, end))
}

/** Markers become spaces and formulas digits, so a sentence is found around them and a formula is never trimmed. */
function maskReadingGaps(text: string, reading: Reading): string {
  const offset = reading.start
  let spaced = text.slice(reading.start, reading.end)
  for (const gap of reading.gaps)
    spaced =
      spaced.slice(0, gap.start - offset) +
      (gap.say ? '0' : ' ').repeat(gap.end - gap.start) +
      spaced.slice(gap.end - offset)
  return spaced
}

/**
 * The reading's sentences. The reader's replacements go in only once the sentences are found, so they never move a
 * sentence's span: a list that changed since a page was planned still names it. They can only leave out a sentence
 * nothing is said of, or add one that was only marks.
 */
function readingUtterances(page: SpeechPageText, reading: Reading, lang: string, options: UtteranceOptions) {
  const out: Utterance[] = []
  if (reading.kind === null && !reading.gaps.some((gap) => gap.say)) return out
  const kind = reading.kind ?? 'text'
  const offset = reading.start
  const spaced = maskReadingGaps(page.text, reading)
  for (const [sentenceStart, sentenceEnd] of sentenceSpans(spaced, lang, { intl: options.intl })) {
    for (const piece of cutLong(spaced, sentenceStart, sentenceEnd)) {
      const start = offset + piece[0]
      const end = offset + piece[1]
      const inside = reading.gaps.filter((gap) => gap.end > start && gap.start < end)
      const replaced = options.replacements ? replacementGaps(page.text, start, end, options.replacements, inside) : []
      const gaps = replaced.length ? [...inside, ...replaced].sort((a, b) => a.start - b.start) : inside
      const say = spoken(page.text, start, end, gaps)
      if (!hasWord(say)) continue
      out.push({ start, end, say, kind, ...(gaps.length ? { gaps } : {}) })
    }
  }
  return out
}

export function utterances(page: SpeechPageText, lang: string, options: UtteranceOptions = {}): Utterance[] {
  const out: Utterance[] = []
  for (const part of readings(page.blocks)) {
    if (!('gaps' in part)) {
      const body = page.text.slice(part.start, part.end)
      if (!body.trim()) continue
      const lead = body.length - body.trimStart().length
      const trail = body.length - body.trimEnd().length
      out.push({ start: part.start + lead, end: part.end - trail, say: CODE_SAY, kind: 'code' })
      continue
    }
    out.push(...readingUtterances(page, part, lang, options))
  }
  return out
}

/** The chapter's number and title as read aloud says them, with the reader's replacements unless they leave nothing. */
export function chapterIntro(
  chapter: Pick<SpeechChapter, 'number' | 'title'>,
  replacements: CompiledReplacements | null = null,
): string {
  const intro = plainIntro(chapter)
  const said = replaceSpoken(intro, replacements)
  return hasWord(said) ? said : intro
}

function plainIntro(chapter: Pick<SpeechChapter, 'number' | 'title'>): string {
  const title = collapse(chapter.title)
  const ended = /[.!?…]$/.test(title) ? title : `${title}.`
  if (chapter.number === null) return ended
  const number = `Chapter ${chapter.number}.`
  return ended.toLowerCase() === number.toLowerCase() ? number : `${number} ${ended}`
}
