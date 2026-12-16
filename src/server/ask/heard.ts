import '@tanstack/react-start/server-only'
import { type ListeningAt, listenHref, placeClock } from '~/shared/audiobooks/listening-place'
import { type AudioWindow, chapterHolding } from '~/shared/audiobooks/overlay'
import { UNSPACED } from '~/shared/audiobooks/transcript'
import { cutLong, sentenceSpans } from '~/shared/read-aloud/sentences'
import { slices } from '../audiobooks/align-place.ts'
import type { TimedWord } from '../audiobooks/transcribe.ts'
import type { TranscriptPiece } from '../audiobooks/transcripts.ts'
import type { BookText, ChapterText, PageText } from './book-text.ts'

const SPACE = /\s/

/** The longest run of characters taken for markup Ask adds: list markers, quote marks and fences are shorter. */
const MARKUP_MAX = 16
/** How many characters have to agree for the two texts to be going together again after a formula. */
const REJOIN = 8
/** How far past a formula either text is searched for the other. */
const FORMULA_MAX = 400

/**
 * Where two texts go together again after a formula, which Ask writes as TeX or the book's own words for it and the
 * page shows as symbols: the nearest place in each where `REJOIN` characters agree, or null.
 */
function rejoin(asked: string, askedFrom: number, heard: string, heardFrom: number): [number, number] | null {
  const within = asked.slice(askedFrom, askedFrom + FORMULA_MAX + REJOIN)
  for (let from = heardFrom; from <= heardFrom + FORMULA_MAX && from + REJOIN <= heard.length; from++) {
    const at = within.indexOf(heard.slice(from, from + REJOIN))
    if (at >= 0) return [askedFrom + at, from]
  }
  return null
}

/**
 * How many of `asked`'s characters hold `heard`, both without whitespace. A character of `asked` that isn't the next one
 * heard is markup, until there are more of them than any markup has. When the two can't be brought together again, it
 * is what was sure before that, so nothing after the place is ever counted.
 */
function lettersHeard(asked: string, heard: string): number {
  let sure = 0
  let next = 0
  for (let at = 0; at < asked.length && next < heard.length; at++) {
    if (asked[at] === heard[next]) {
      sure = at + 1
      next++
    } else if (at - sure >= MARKUP_MAX) {
      const together = rejoin(asked, sure, heard, next)
      if (!together) break
      /** The loop's own step lands on the first character that agrees. */
      at = together[0] - 1
      sure = together[0]
      next = together[1]
    }
  }
  return sure
}

/**
 * The book's text up to a sentence of page `pageIndex`, for a listener: that page ends with the sentence, and there
 * are no pages after it. `heard` is the page's text, as `BookPage` has it, up to the sentence's end.
 */
export function textUpTo(text: BookText, pageIndex: number, heard: string): BookText {
  const page = text.pages[pageIndex]
  if (!page) throw new Error(`No page at index ${pageIndex}`)
  const letters = page.blocks.map((block) => block.replace(/\s+/g, ''))
  let left = lettersHeard(letters.join(''), heard.replace(/\s+/g, ''))
  const blocks: string[] = []
  for (const [i, block] of page.blocks.entries()) {
    const length = letters[i]?.length ?? 0
    if (left >= length) blocks.push(block)
    else if (left > 0) blocks.push(cutAtLetter(block, left))
    left -= length
    if (left <= 0) break
  }
  return { ...text, pages: [...text.pages.slice(0, pageIndex), { ...page, blocks }] }
}

/** The start of `block` that holds `letters` characters, not counting whitespace. */
function cutAtLetter(block: string, letters: number): string {
  let end = 0
  for (let left = letters; left > 0; end++) if (!SPACE.test(block[end] ?? '')) left--
  return block.slice(0, end)
}

/** The most of what was just heard that is sent as the passage a question is about, in characters. */
const PASSAGE_MAX = 800

/** The last of the text up to a listener's place, from where a sentence starts: what "just now" means there. */
export function justHeard(text: BookText, language: string): string {
  const blocks: string[] = []
  let length = 0
  for (const block of text.pages.flatMap((page) => page.blocks).reverse()) {
    blocks.unshift(block)
    length += block.length
    if (length >= PASSAGE_MAX) break
  }
  const heard = blocks.join('\n\n')
  if (heard.length <= PASSAGE_MAX) return heard
  const from = heard.length - PASSAGE_MAX
  const sentence = sentenceSpans(heard, language).find(([start]) => start >= from)
  if (sentence) return heard.slice(sentence[0]).trim()
  /** One sentence longer than the passage, as where a transcript has no full stops: from its next word. */
  return heard
    .slice(from)
    .replace(/^\S*\s/, '')
    .trim()
}

/** An audiobook as its transcript is read: each chapter's title and window in its file. */
export interface HeardAudiobook {
  id: string
  language: string
  chapters: readonly (AudioWindow & { title: string })[]
}

/** How much of an audio chapter one page of its transcript holds. */
const PAGE_MS = 120_000
/** The longest a block of a transcript is, in characters. */
const BLOCK_MAX = 600

/** The words heard by `at`, by audio chapter: those of the chapters before it, and those that have ended in its file. */
function wordsHeard(
  { chapters }: HeardAudiobook,
  pieces: readonly TranscriptPiece[],
  at: ListeningAt,
): Map<number, TimedWord[]> {
  const heard = new Map<number, TimedWord[]>()
  const playing = chapters.find((chapter) => chapter.position === at.episode)
  if (!playing) return heard
  const placeMs = playing.startMs + at.ms
  let holding: HeardAudiobook['chapters'][number] | undefined
  for (const { fileN, words } of pieces)
    for (const word of words) {
      /** Words come in order, so the chapter that held the last one nearly always holds this one. */
      holding =
        chapterHolding(holding ? [holding] : [], fileN, word.startMs) ?? chapterHolding(chapters, fileN, word.startMs)
      if (!holding || holding.position > at.episode || (fileN === playing.fileN && word.endMs > placeMs)) continue
      const inChapter = heard.get(holding.position)
      if (inChapter) inChapter.push(word)
      else heard.set(holding.position, [word])
    }
  return heard
}

/** Words as a line of text, with where each begins in it. */
function joined(words: readonly TimedWord[]): { line: string; starts: number[] } {
  let line = ''
  const starts = words.map(({ text }) => {
    if (line && !UNSPACED.test(line.at(-1) ?? '') && !UNSPACED.test(text[0] ?? '')) line += ' '
    const start = line.length
    line += text
    return start
  })
  return { line, starts }
}

/** The sentences of one audio chapter, in blocks, by the two minutes of it each begins in. */
function chapterBlocks(words: readonly TimedWord[], chapterMs: number, language: string): Map<number, string[]> {
  const { line, starts } = joined(words)
  const pages = new Map<number, string[]>()
  let word = 0
  for (const [from, to] of sentenceSpans(line, language))
    for (const [start, end] of cutLong(line, from, to, BLOCK_MAX)) {
      while ((starts[word + 1] ?? line.length) <= start) word++
      const page = Math.floor(((words[word]?.startMs ?? chapterMs) - chapterMs) / PAGE_MS)
      const sentence = line.slice(start, end)
      const blocks = pages.get(page) ?? []
      const last = blocks.at(-1)
      if (last !== undefined && last.length + 1 + sentence.length <= BLOCK_MAX)
        blocks[blocks.length - 1] = `${last} ${sentence}`
      else blocks.push(sentence)
      pages.set(page, blocks)
    }
  return pages
}

/**
 * An audiobook's transcript up to the last word that ended by `at`, as Ask reads a book: a chapter for each audio
 * chapter up to it, and a page for every two minutes with words, linked to where they begin. Finding the sentences of a
 * long book takes a while, so the server answers others between its chapters.
 */
export async function transcriptText(
  audiobook: HeardAudiobook,
  pieces: readonly TranscriptPiece[],
  at: ListeningAt,
): Promise<BookText> {
  const pause = slices()
  const heard = wordsHeard(audiobook, pieces, at)
  const chapters: ChapterText[] = []
  const pages: PageText[] = []
  const reached = audiobook.chapters
    .filter((chapter) => chapter.position <= at.episode)
    .sort((a, b) => a.position - b.position)
  for (const [chapterIndex, { position, title, startMs }] of reached.entries()) {
    await pause()
    const byPage = chapterBlocks(heard.get(position) ?? [], startMs, audiobook.language)
    chapters.push({ title, slug: String(position), firstPage: pages.length, pageCount: byPage.size })
    for (const [page, blocks] of byPage) {
      const from = placeClock(page * PAGE_MS)
      pages.push({
        href: listenHref(audiobook.id, { episode: position, ms: page * PAGE_MS }),
        label: `Ch. ${position} · ${from}`,
        heading: `Chapter ${position}: ${title}, from ${from}`,
        chapterIndex,
        printedPage: null,
        blocks,
      })
    }
  }
  return { kind: 'chapter', chapters, pages }
}
