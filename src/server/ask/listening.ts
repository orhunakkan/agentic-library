import '@tanstack/react-start/server-only'
import {
  estimatePlace,
  type ListeningAskState,
  type ListeningAt,
  type ListeningBasis,
  placeClock,
} from '~/shared/audiobooks/listening-place'
import type { PairChapterMap } from '~/shared/content/private-book'
import type { BookPage } from '~/shared/highlights/page-text'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { chapterMap } from '../audiobooks/pairing.ts'
import { type AudiobookChapterRow, audiobookChapters } from '../audiobooks/store.ts'
import { transcriptView, transcriptWords } from '../audiobooks/transcripts.ts'
import { openBook } from '../books/book.ts'
import type { Db } from '../db.ts'
import { signedInRead } from '../signed-in.ts'
import { type AskBook, type AskTextBook, openAskBook } from './ask.ts'
import { textUpTo, transcriptText } from './heard.ts'

/** Where a listener is, with the book up to there and nothing later. */
export interface ListeningPlace {
  basis: ListeningBasis
  book: AskBook
  /** The last page of the book's text, which the place is on. */
  pageIndex: number
  /** The place in words: 12:34 into audio chapter 5, “The Storm”. */
  where: string
  /** The language of the text. */
  language: string
  /** The slug the conversation is kept under: the paired ebook's, so it is one with the reader's, or the audiobook's. */
  conversation: string
}

/** Why there is nothing to answer from at a place, with how much is transcribed while that is under way. */
export type ListeningProblem =
  | { problem: 'not_found' | 'too_early' | 'no_text' }
  | { problem: 'transcribing'; done: number; pieces: number }

/** The text and page a place comes to, from one of the bases. */
type Found = Pick<ListeningPlace, 'basis' | 'book' | 'pageIndex'>

/** How long after a sentence began it still says where the listener is, when none after it was found in the ebook. */
const SENTENCE_HOLDS_MS = 2 * 60_000

/**
 * The paired ebook up to the sentence being narrated, when one of the ebook's sentences began in the last two minutes
 * of this audio chapter.
 */
async function atSentence(
  db: Db,
  audiobookId: string,
  ebook: AskTextBook,
  pages: readonly BookPage[],
  chapter: AudiobookChapterRow,
  ms: number,
): Promise<Found | null> {
  const placeMs = chapter.startMs + ms
  const [clip] = await db<{ ebookChapter: number; page: number; end: number }[]>`
    select ebook_chapter as "ebookChapter", page, end_offset as "end" from user_book_overlay_clips
    where book_id = ${audiobookId} and file_n = ${chapter.fileN} and ebook_chapter is not null
      and start_ms between ${Math.max(chapter.startMs, placeMs - SENTENCE_HOLDS_MS)} and ${placeMs}
    order by start_ms desc, seq desc limit 1`
  if (!clip) return null
  const pageIndex = pages.findIndex((page) => page.chapterIndex === clip.ebookChapter && page.page === clip.page)
  const page = pages[pageIndex]
  if (!page) return null
  const text = textUpTo(ebook.text, pageIndex, page.text.slice(0, clip.end))
  return { basis: 'sentence', book: { found: ebook.found, text }, pageIndex }
}

/**
 * The audiobook's transcript up to the place: null when it has none, or not all of the audio before the place is
 * transcribed, and 'silent' when that is done but nothing has been said yet, as in a book's opening music.
 */
async function inTranscript(
  db: Db,
  audiobook: { id: string; language: string; found: AskBook['found'] },
  chapters: readonly AudiobookChapterRow[],
  chapter: AudiobookChapterRow,
  at: ListeningAt,
): Promise<Found | 'silent' | null> {
  const placeMs = chapter.startMs + at.ms
  const pieces = await transcriptWords(db, audiobook.id)
  const heard = pieces.filter(
    ({ fileN, startMs }) => fileN < chapter.fileN || (fileN === chapter.fileN && startMs < placeMs),
  )
  if (!pieces.length || !heard.every((piece) => piece.done)) return null
  const text = await transcriptText({ ...audiobook, chapters }, heard, at)
  return text.pages.length
    ? { basis: 'transcript', book: { found: audiobook.found, text }, pageIndex: text.pages.length - 1 }
    : 'silent'
}

/** The paired ebook up to the last page that ends before a cautious estimate of the place, from the chapters matched. */
function byChapter(
  ebook: AskTextBook,
  pages: readonly BookPage[],
  chapters: readonly AudiobookChapterRow[],
  { map, textChapters }: PairChapterMap,
  at: ListeningAt,
): Found | null {
  const chars = textChapters.map(() => 0)
  const ends = pages.map(({ chapterIndex, text }) => {
    const end = (chars[chapterIndex] ?? 0) + text.length
    chars[chapterIndex] = end
    return end
  })
  const audio = chapters.map((chapter) => chapter.durationMs)
  const place = estimatePlace(audio, map, chars, at)
  if (!place) return null
  const pageIndex = pages.findLastIndex(
    ({ chapterIndex }, i) =>
      chapterIndex < place.chapter || (chapterIndex === place.chapter && (ends[i] ?? 0) <= place.chars),
  )
  if (pageIndex < 0) return null
  const text = { ...ebook.text, pages: ebook.text.pages.slice(0, pageIndex + 1) }
  return { basis: 'chapter', book: { found: ebook.found, text }, pageIndex }
}

/**
 * What Ask can answer from at a place in the reader's audiobook, from the surest to the least: the paired ebook up to
 * the sentence being narrated; the audiobook's transcript up to the last word heard, once all before it is done; or the
 * ebook up to an estimate. `episode` is the player's, the audio chapter's position. The text holds nothing after the
 * place, whatever is asked of it.
 */
export async function listeningPlace(
  db: Db,
  userId: number,
  audiobookId: string,
  { episode, positionMs }: { episode: string; positionMs: number },
): Promise<ListeningPlace | ListeningProblem> {
  const slug = privateBookSlug(audiobookId)
  const audiobook = await openBook(db, userId, slug)
  if (audiobook?.format !== 'audio') return { problem: 'not_found' }
  const chapters = await audiobookChapters(db, userId, audiobookId)
  const chapter = chapters.find(({ position }) => String(position) === episode)
  if (!chapter) return { problem: 'not_found' }
  const at = { episode: chapter.position, ms: Math.min(Math.max(0, Math.floor(positionMs)), chapter.durationMs) }
  const pair = await chapterMap(db, userId, audiobookId)
  const ebook = pair && (await openAskBook(db, userId, pair.ebookSlug))
  const pages = ebook ? await ebook.textBook.pages() : []

  const sentence = ebook && (await atSentence(db, audiobookId, ebook, pages, chapter, at.ms))
  const heard = { id: audiobookId, language: audiobook.language, found: audiobook }
  const transcribed = sentence ?? (await inTranscript(db, heard, chapters, chapter, at))
  const silent = transcribed === 'silent'
  const found = (silent ? null : transcribed) ?? (ebook && byChapter(ebook, pages, chapters, pair, at))
  if (found)
    return {
      ...found,
      where: `${placeClock(at.ms)} into audio chapter ${chapter.position}, “${chapter.title}”`,
      language: (found.basis !== 'transcript' && ebook ? ebook.textBook : audiobook).language,
      conversation: ebook ? ebook.found.slug : slug,
    }
  if (ebook || silent) return { problem: 'too_early' }
  const transcript = await transcriptView(db, userId, audiobookId)
  return transcript?.state === 'waiting'
    ? { problem: 'transcribing', done: transcript.done, pieces: transcript.pieces }
    : { problem: 'no_text' }
}

/**
 * Whether Ask can answer at a place in the reader's audiobook, and what from, for the player to say before anything is
 * asked. None of the text is sent.
 */
export function listeningAskState(
  request: Request,
  { id, episode, positionMs }: { id: string; episode: string; positionMs: number },
): Promise<ListeningAskState> {
  return signedInRead(request, 'listening place', async ({ session, db }): Promise<ListeningAskState> => {
    const place = await listeningPlace(db, session.userId, id, { episode, positionMs })
    if ('basis' in place) {
      const { basis, conversation, language } = place
      return { state: 'ready', basis, conversation, language }
    }
    if (place.problem === 'transcribing') return { state: 'transcribing', done: place.done, pieces: place.pieces }
    return { state: place.problem === 'not_found' ? 'unavailable' : place.problem }
  })
}
