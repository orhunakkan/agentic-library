import type { SpeechBlock, SpeechChapter, SpeechPageText } from './speech-text.ts'

export const MAX_UTTERANCE = 200

export const CODE_SAY = 'Code example.'

export interface Utterance {
  start: number
  end: number
  say: string
  kind: Exclude<SpeechBlock['kind'], 'skip'>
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

/** A run of blocks read as one: a block and those that join it across skipped markers, which `gaps` holds. */
interface Reading {
  start: number
  end: number
  kind: Exclude<SpeechBlock['kind'], 'skip' | 'code'> | null
  gaps: [number, number][]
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
    const kind = block.kind === 'skip' ? null : block.kind
    if (reading && block.joins && (kind === null || reading.kind === null || reading.kind === kind)) {
      reading.end = block.end
      reading.kind ??= kind
    } else {
      reading = { start: block.start, end: block.end, kind, gaps: [] }
      out.push(reading)
    }
    if (block.kind === 'skip') reading.gaps.push([block.start, block.end])
  }
  return out
}

/** The text of `body` from `start` to `end`, leaving out the `gaps`, which are in order and count from 0. */
function withoutGaps(body: string, start: number, end: number, gaps: readonly [number, number][]): string {
  let out = ''
  let at = start
  for (const [gapStart, gapEnd] of gaps) {
    if (gapEnd <= at || gapStart >= end) continue
    out += body.slice(at, Math.max(at, gapStart))
    at = Math.min(end, gapEnd)
  }
  return out + body.slice(at, end)
}

function readingUtterances(page: SpeechPageText, reading: Reading, lang: string, intl: boolean | undefined) {
  const out: Utterance[] = []
  if (reading.kind === null) return out
  const offset = reading.start
  const body = page.text.slice(reading.start, reading.end)
  const gaps = reading.gaps.map(([a, b]): [number, number] => [a - offset, b - offset])
  let spaced = body
  for (const [a, b] of gaps) spaced = spaced.slice(0, a) + ' '.repeat(b - a) + spaced.slice(b)
  for (const [a, b] of sentenceSpans(spaced, lang, { intl })) {
    for (const [s, e] of cutLong(spaced, a, b)) {
      if (!HAS_WORD.test(spaced.slice(s, e))) continue
      const say = collapse(withoutGaps(body, s, e, gaps))
      out.push({ start: offset + s, end: offset + e, say, kind: reading.kind })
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
