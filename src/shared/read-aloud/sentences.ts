import type { SayGap } from './alignment.ts'
import type { SpeechBlock, SpeechChapter, SpeechPageText } from './speech-text.ts'

export const MAX_UTTERANCE = 200

export const CODE_SAY = 'Code example.'

export interface Utterance {
  start: number
  end: number
  say: string
  kind: Exclude<SpeechBlock['kind'], 'skip' | 'math'>
  /** The markers and formulas inside the span, said as `say` instead of their text; see sayMap. */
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

const HAS_WORD = /[\p{L}\p{N}]/u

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

export function cutLong(text: string, start: number, end: number, max = MAX_UTTERANCE): [number, number][] {
  const out: [number, number][] = []
  let pieceStart = start
  let last = end
  while (last > pieceStart && /\s/.test(text[last - 1] ?? '')) last--
  while (pieceStart < last) {
    while (pieceStart < last && /\s/.test(text[pieceStart] ?? '')) pieceStart++
    if (last - pieceStart <= max) {
      out.push([pieceStart, last])
      break
    }
    const window = text.slice(pieceStart, pieceStart + max)
    let cut = Math.max(...[',', ';', ':', '—'].map((mark) => window.lastIndexOf(mark))) + 1
    if (cut <= 0) cut = window.lastIndexOf(' ')
    if (cut <= 0) {
      cut = max
      if (/[\uD800-\uDBFF]/.test(window[max - 1] ?? '')) cut--
    }
    let e = pieceStart + cut
    while (e > pieceStart && /\s/.test(text[e - 1] ?? '')) e--
    out.push([pieceStart, e])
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

/**
 * What is said for `body` from `start` to `end`: its text, with each gap said as its `say` where the gap starts in
 * that stretch. The gaps are in order and count from 0.
 */
function spoken(body: string, start: number, end: number, gaps: readonly SayGap[]): string {
  let out = ''
  let at = start
  for (const gap of gaps) {
    if (gap.end <= at || gap.start >= end) continue
    out += body.slice(at, Math.max(at, gap.start))
    if (gap.say && gap.start >= start) out += ` ${gap.say} `
    at = Math.min(end, gap.end)
  }
  return out + body.slice(at, end)
}

function readingUtterances(page: SpeechPageText, reading: Reading, lang: string, intl: boolean | undefined) {
  const out: Utterance[] = []
  if (reading.kind === null && !reading.gaps.some((gap) => gap.say)) return out
  const kind = reading.kind ?? 'text'
  const offset = reading.start
  const body = page.text.slice(reading.start, reading.end)
  const gaps = reading.gaps.map((gap) => ({ ...gap, start: gap.start - offset, end: gap.end - offset }))
  /** Markers become spaces and formulas digits, so a sentence is found around them and a formula is never trimmed. */
  let spaced = body
  for (const { start, end, say } of gaps)
    spaced = spaced.slice(0, start) + (say ? '0' : ' ').repeat(end - start) + spaced.slice(end)
  for (const [a, b] of sentenceSpans(spaced, lang, { intl })) {
    for (const [s, e] of cutLong(spaced, a, b)) {
      const say = collapse(spoken(body, s, e, gaps))
      if (!HAS_WORD.test(say)) continue
      const utterance: Utterance = { start: offset + s, end: offset + e, say, kind }
      const inside = reading.gaps.filter((gap) => gap.end > utterance.start && gap.start < utterance.end)
      if (inside.length) utterance.gaps = inside
      out.push(utterance)
    }
  }
  return out
}

export function utterances(page: SpeechPageText, lang: string, options: { intl?: boolean } = {}): Utterance[] {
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
    out.push(...readingUtterances(page, part, lang, options.intl))
  }
  return out
}

export function chapterIntro(chapter: Pick<SpeechChapter, 'number' | 'title'>): string {
  const title = collapse(chapter.title)
  const ended = /[.!?…]$/.test(title) ? title : `${title}.`
  if (chapter.number === null) return ended
  const number = `Chapter ${chapter.number}.`
  return ended.toLowerCase() === number.toLowerCase() ? number : `${number} ${ended}`
}
