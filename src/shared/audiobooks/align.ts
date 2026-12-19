import { UNSPACED } from './transcript.ts'

/** A word of a transcript: what was heard, and when in which of the audiobook's files. */
export interface SpokenWord {
  text: string
  fileN: number
  startMs: number
  endMs: number
}

/** When a sentence is read: a stretch of one audio file. */
export interface SentenceTime {
  fileN: number
  startMs: number
  endMs: number
}

/**
 * The least share of a transcript's tokens found in the book. With less, the audiobook is of another book, or another
 * translation, and the few matches are only words every book has.
 */
export const MIN_MATCHED = 0.25

/** The share of a sentence's tokens that must be found for it to be marked. One of one or two needs them all. */
const MIN_OF_SENTENCE = 0.6
const SHORT_SENTENCE = 2

/**
 * The most cells matched between two anchors, about 2,000 tokens by 2,000. A longer stretch with no anchor in it is
 * text the narrator skipped, or words that aren't in the book.
 */
const MAX_CELLS = 4_000_000

/** How many texts are split into tokens, or runs of tokens counted, between pauses. */
const STEP = 5_000

/**
 * Accents, the points Hebrew and Arabic are mostly written without, and apostrophes. The marks among Hebrew's points
 * that stand between words, such as the maqaf, aren't dropped, so they part words like any other punctuation.
 */
const DROPPED = /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u064b-\u065f\u0670'’ʼ]/g
const TOKEN = new RegExp(`${UNSPACED.source}|(?:(?!${UNSPACED.source})[\\p{L}\\p{N}\\p{M}])+`, 'gu')

/**
 * A text as the words that are compared: without case, accents, apostrophes or punctuation, so "Don’t" in a book is
 * "dont" however it was heard. Each character of a script written without spaces is a token of its own.
 */
export const tokensOf = (text: string): string[] =>
  text.normalize('NFD').replace(DROPPED, '').normalize('NFKC').toLowerCase().match(TOKEN) ?? []

/** A run of texts as one list of tokens, each by its number, with the text each came from. */
interface Tokens {
  ids: number[]
  from: number[]
}

type Pause = () => Promise<void>

/** The number `key` has in `numbers`, given the next one the first time it is seen. */
function numberOf<K>(numbers: Map<K, number>, key: K): number {
  let id = numbers.get(key)
  if (id === undefined) {
    id = numbers.size
    numbers.set(key, id)
  }
  return id
}

async function numbered(texts: readonly string[], numbers: Map<string, number>, pause: Pause): Promise<Tokens> {
  const tokens: Tokens = { ids: [], from: [] }
  for (const [i, text] of texts.entries()) {
    if (i % STEP === STEP - 1) await pause()
    for (const token of tokensOf(text)) {
      tokens.ids.push(numberOf(numbers, token))
      tokens.from.push(i)
    }
  }
  return tokens
}

/** Room for 67 million numbers in each half of a pair, which a double holds exactly. */
const HALF = 2 ** 26

/**
 * Numbers each pair of things `apart` places from each other, the same pair alike in both lists, so numbering pairs of
 * pairs gives runs of four, and pairs of those runs of eight.
 */
async function pairs(lists: readonly (readonly number[])[], apart: number, pause: Pause): Promise<number[][]> {
  const numbers = new Map<number, number>()
  const out: number[][] = []
  for (const list of lists) {
    const paired: number[] = []
    for (let i = 0; i + apart < list.length; i++) {
      if (i % (STEP * 10) === 0) await pause()
      paired.push(numberOf(numbers, (list[i] as number) * HALF + (list[i + apart] as number)))
    }
    out.push(paired)
  }
  return out
}

/** Where each number that occurs once in a list is, by the number; -1 for one that repeats. */
async function onlyPlaces(list: readonly number[], pause: Pause): Promise<Map<number, number>> {
  const places = new Map<number, number>()
  for (const [i, id] of list.entries()) {
    if (i % (STEP * 10) === 0) await pause()
    places.set(id, places.has(id) ? -1 : i)
  }
  return places
}

/** A run of tokens the book and the transcript share: where it starts in each. */
interface Anchor {
  book: number
  said: number
}

/** The longest chain of anchors, given in the book's order, that is in order in the transcript too. */
async function longestChain(anchors: readonly Anchor[], pause: Pause): Promise<Anchor[]> {
  /** For each length, the anchor ending a chain of it earliest in the transcript, and for each anchor the one before. */
  const ends: number[] = []
  const before = new Int32Array(anchors.length)
  for (const [i, { said }] of anchors.entries()) {
    if (i % (STEP * 10) === 0) await pause()
    let low = 0
    let high = ends.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((anchors[ends[middle] as number] as Anchor).said < said) low = middle + 1
      else high = middle
    }
    before[i] = low ? (ends[low - 1] as number) : -1
    ends[low] = i
  }
  const chain: Anchor[] = []
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i] as number) chain.push(anchors[i] as Anchor)
  return chain.reverse()
}

/** The runs found once in the book and once in the transcript, so each can only be the same place in both. */
async function anchorsOf(book: readonly number[], said: readonly number[], run: 4 | 8, pause: Pause) {
  let lists: readonly (readonly number[])[] = [book, said]
  for (let apart = 1; apart < run; apart *= 2) lists = await pairs(lists, apart, pause)
  const [bookRuns = [], saidRuns = []] = lists
  const inBook = await onlyPlaces(bookRuns, pause)
  const inSaid = await onlyPlaces(saidRuns, pause)
  const anchors: Anchor[] = []
  for (const [place, id] of bookRuns.entries()) {
    if (place % (STEP * 10) === 0) await pause()
    const other = inBook.get(id) === place ? (inSaid.get(id) ?? -1) : -1
    if (other >= 0) anchors.push({ book: place, said: other })
  }
  return longestChain(anchors, pause)
}

/** A stretch of the book's tokens and the transcript's, each from its start up to its end. */
interface Gap {
  bookFrom: number
  bookTo: number
  saidFrom: number
  saidTo: number
}

const [BOTH, BOOK_ONLY, SAID_ONLY] = [0, 1, 2]

/**
 * Matches what is between two anchors, token by token (Needleman–Wunsch: 2 for an equal pair, -1 for a different one
 * or for leaving one out), and notes the equal pairs in `found`.
 */
function matchGap(book: readonly number[], said: readonly number[], gap: Gap, found: Int32Array): void {
  const rows = gap.bookTo - gap.bookFrom
  const columns = gap.saidTo - gap.saidFrom
  if (!rows || !columns || rows * columns > MAX_CELLS) return
  const width = columns + 1
  const steps = new Uint8Array((rows + 1) * width).fill(SAID_ONLY, 1, width)
  let above = Int32Array.from({ length: width }, (_, column) => -column)
  let scores = new Int32Array(width)
  for (let row = 1; row <= rows; row++) {
    const token = book[gap.bookFrom + row - 1]
    scores[0] = -row
    steps[row * width] = BOOK_ONLY
    for (let column = 1; column <= columns; column++) {
      const both = (above[column - 1] as number) + (token === said[gap.saidFrom + column - 1] ? 2 : -1)
      const bookOnly = (above[column] as number) - 1
      const saidOnly = (scores[column - 1] as number) - 1
      let best = both
      let step = BOTH
      if (bookOnly > best) {
        best = bookOnly
        step = BOOK_ONLY
      }
      if (saidOnly > best) {
        best = saidOnly
        step = SAID_ONLY
      }
      scores[column] = best
      steps[row * width + column] = step
    }
    ;[above, scores] = [scores, above]
  }
  let row = rows
  let column = columns
  while (row || column) {
    const step = steps[row * width + column]
    if (step !== SAID_ONLY) row--
    if (step !== BOOK_ONLY) column--
    const at = gap.bookFrom + row
    const heard = gap.saidFrom + column
    if (step === BOTH && book[at] === said[heard]) found[at] = heard
  }
}

/** For each of the book's tokens, the transcript's token that says it, or -1. */
async function matchTokens(book: readonly number[], said: readonly number[], run: 4 | 8, pause: Pause) {
  const found = new Int32Array(book.length).fill(-1)
  let [bookFrom, saidFrom] = [0, 0]
  for (const anchor of await anchorsOf(book, said, run, pause)) {
    /** An anchor may begin inside the one before it: only what is past that one counts. */
    const past = Math.max(0, bookFrom - anchor.book, saidFrom - anchor.said)
    if (past >= run) continue
    const [bookTo, saidTo] = [anchor.book + past, anchor.said + past]
    if (bookTo > bookFrom || saidTo > saidFrom) {
      matchGap(book, said, { bookFrom, bookTo, saidFrom, saidTo }, found)
      await pause()
    }
    for (let i = past; i < run; i++) found[anchor.book + i] = anchor.said + i
    ;[bookFrom, saidFrom] = [anchor.book + run, anchor.said + run]
  }
  matchGap(book, said, { bookFrom, bookTo: book.length, saidFrom, saidTo: said.length }, found)
  return found
}

/** When a sentence is read, from its first token heard to its last, or null when too few of them were. */
function timeOf(heard: readonly SpokenWord[], tokens: number): SentenceTime | null {
  const [first, last] = [heard[0], heard.at(-1)]
  const enough = tokens <= SHORT_SENTENCE ? heard.length === tokens : heard.length >= tokens * MIN_OF_SENTENCE
  if (!first || !last || !enough || first.fileN !== last.fileN) return null
  return { fileN: first.fileN, startMs: first.startMs, endMs: Math.max(last.endMs, first.startMs + 1) }
}

/**
 * Finds when each of a book's sentences, in order, is read, from the words heard in the whole audiobook, in order; null
 * for one that wasn't, or not enough of it. The whole book is matched at once, so chapters needn't be: first by runs of
 * words that are in both once, then word by word between them. `pause` is awaited between steps, so a server can answer
 * others meanwhile.
 */
export async function alignSentences(
  sentences: readonly string[],
  words: readonly SpokenWord[],
  pause: Pause,
): Promise<(SentenceTime | null)[]> {
  const numbers = new Map<string, number>()
  const book = await numbered(sentences, numbers, pause)
  const unspaced = new Set([...numbers].filter(([token]) => UNSPACED.test(token)).map(([, id]) => id))
  const run = book.ids.filter((id) => unspaced.has(id)).length > book.ids.length / 2 ? 8 : 4
  const said = await numbered(
    words.map((word) => word.text),
    numbers,
    pause,
  )
  const found = await matchTokens(book.ids, said.ids, run, pause)
  const matched = found.reduce((sum, at) => sum + (at >= 0 ? 1 : 0), 0)
  if (!matched || matched < said.ids.length * MIN_MATCHED) return sentences.map(() => null)

  const heard: SpokenWord[][] = sentences.map(() => [])
  const tokens = new Int32Array(sentences.length)
  for (const [i, at] of found.entries()) {
    const sentence = book.from[i] as number
    tokens[sentence] = (tokens[sentence] as number) + 1
    if (at >= 0) heard[sentence]?.push(words[said.from[at] as number] as SpokenWord)
  }
  return heard.map((matches, i) => timeOf(matches, tokens[i] as number))
}
