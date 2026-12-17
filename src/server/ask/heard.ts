import '@tanstack/react-start/server-only'
import { type ListeningAt, listenHref, placeClock } from '~/shared/audiobooks/listening-place'
import { type AudioWindow, chapterHolding } from '~/shared/audiobooks/overlay'
import { UNSPACED } from '~/shared/audiobooks/transcript'
import { htmlTextBlocks, withoutReadings } from '~/shared/content/html-text'
import { chapterPageText } from '~/shared/highlights/page-text'
import { cutLong, sentenceSpans } from '~/shared/read-aloud/sentences'
import { slices } from '../audiobooks/align-place.ts'
import type { TimedWord } from '../audiobooks/transcribe.ts'
import type { TranscriptPiece } from '../audiobooks/transcripts.ts'
import type { BookText, ChapterText, PageText } from './book-text.ts'

/** What a page's HTML is made of as its text counts it: a tag, which is no text, an entity, or any other character. */
const PIECES = /<[^>]*>|&(?:#x?[0-9a-f]+|[a-z]+);|[\s\S]/gi

/**
 * The start of a page's HTML that holds the first `end` characters of its text, as `chapterPageText` has it. A formula
 * is kept whole or left out: one that isn't over at `end` is cut before.
 */
function htmlUpTo(html: string, end: number): string {
  let counted = 0
  let at = 0
  let formula: number | null = null
  for (const [piece] of html.matchAll(PIECES)) {
    const tag = piece.length > 1 && piece.startsWith('<')
    if (counted >= end && (formula === null || !tag)) break
    if (/^<math\b/i.test(piece)) formula = at
    at += piece.length
    if (/^<\/math>/i.test(piece)) formula = null
    /** Read only where it can be shorter than it is written, an entity, as this runs for every character of a page. */
    if (!tag) counted += piece.length > 1 ? chapterPageText(piece).length : 1
  }
  return html.slice(0, formula ?? at)
}

/**
 * The book's text up to a sentence of page `pageIndex`, for a listener: that page ends with the sentence, and there
 * are no pages after it. `html` is the page, and `end` where the sentence ends in its text, as `BookPage` counts it.
 */
export function textUpTo(text: BookText, pageIndex: number, html: string, end: number): BookText {
  const page = text.pages[pageIndex]
  if (!page) throw new Error(`No page at index ${pageIndex}`)
  const blocks = htmlTextBlocks(htmlUpTo(withoutReadings(html), end))
  return { ...text, pages: [...text.pages.slice(0, pageIndex), { ...page, blocks }] }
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

/**
 * The words heard by `at`, by audio chapter: those of the chapters before it, and those that have ended in its file. A
 * piece without times has its words shared out over it, so they may be said any time up to its end.
 */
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
  for (const { fileN, words, timed, endMs } of pieces) {
    const inFile = fileN === playing.fileN
    if (inFile && !timed && endMs > placeMs) continue
    for (const word of words) {
      /** Words come in order, so the chapter that held the last one nearly always holds this one. */
      holding =
        chapterHolding(holding ? [holding] : [], fileN, word.startMs) ?? chapterHolding(chapters, fileN, word.startMs)
      if (!holding || holding.position > at.episode || (inFile && word.endMs > placeMs)) continue
      const inChapter = heard.get(holding.position)
      if (inChapter) inChapter.push(word)
      else heard.set(holding.position, [word])
    }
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
