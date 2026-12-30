import '@tanstack/react-start/server-only'
import { backMatterFrom, type ChapterMap, sureMatches } from '~/shared/audiobooks/chapter-map'
import {
  CAUTION,
  estimatePlace,
  type ListeningAskState,
  type ListeningAt,
  type ListeningBasis,
  placeClock,
  readLater,
} from '~/shared/audiobooks/listening-place'
import type { BookPage } from '~/shared/highlights/page-text'
import { sentenceSpans } from '~/shared/read-aloud/sentences'
import type { SpeechPageText } from '~/shared/read-aloud/speech-text'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { chapterMap } from '../audiobooks/pairing.ts'
import { type AudiobookChapterRow, audiobookChapters } from '../audiobooks/store.ts'
import { PIECE_MS } from '../audiobooks/transcribe.ts'
import { transcriptView, transcriptWords } from '../audiobooks/transcripts.ts'
import { openBook } from '../books/book.ts'
import type { Db } from '../db.ts'
import { signedInRead } from '../signed-in.ts'
import { type AskBook, type AskTextBook, openAskBook } from './ask.ts'
import type { BookText } from './book-text.ts'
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
  | { problem: 'not_found' | 'too_early' }
  /** `paired`: there is an ebook, but none of its chapters is matched. */
  | { problem: 'no_text'; paired: boolean }
  | { problem: 'transcribing'; done: number; pieces: number }

/** The text and page a place comes to, from one of the bases. */
type Found = Pick<ListeningPlace, 'basis' | 'book' | 'pageIndex'>

/** How long after a sentence began it still says where the listener is, when none after it was found in the ebook. */
const SENTENCE_HOLDS_MS = 2 * 60_000

/** The reader's pair at a place: the ebook Ask reads, its pages, and which of its chapters each audio chapter reads. */
interface Pair {
  ebook: AskTextBook
  pages: readonly BookPage[]
  map: ChapterMap
}

/** A book's text without the pages of `chapters`, which are still to be heard though they come earlier in print. */
function without(text: BookText, chapters: ReadonlySet<number>): BookText {
  if (!chapters.size) return text
  const pages = text.pages.map((page) => (chapters.has(page.chapterIndex) ? { ...page, blocks: [] } : page))
  return { ...text, pages }
}

const hasText = (text: BookText) => text.pages.some((page) => page.blocks.length > 0)

/**
 * Where what has been said of a clip ends in its page's text. A clip of a narrated EPUB may be a paragraph or several,
 * so it gives its sentences begun by the share of its time heard, kept a little back as the narrator's pace varies.
 * Sentences are found in each block of `page`, as its text has nothing between two paragraphs.
 */
function clipHeardTo(page: SpeechPageText, clip: PlacedClip, placeMs: number, language: string): number {
  const share = (placeMs - clip.startMs) / (clip.endMs - clip.startMs)
  if (share >= 1) return clip.end
  const begun = clip.start + (clip.end - clip.start) * share * CAUTION
  const inside = page.blocks.filter((block) => !block.joins && block.start > clip.start && block.start < clip.end)
  const edges = [clip.start, ...inside.map((block) => block.start), clip.end]
  const sentences = edges.slice(1).flatMap((to, i) =>
    sentenceSpans(page.text.slice(edges[i], to), language).map(([start, end]) => ({
      start: (edges[i] ?? 0) + start,
      end: (edges[i] ?? 0) + end,
    })),
  )
  return sentences.findLast(({ start }) => start <= begun)?.end ?? clip.start
}

interface PlacedClip {
  ebookChapter: number
  page: number
  start: number
  end: number
  startMs: number
  endMs: number
}

/**
 * The paired ebook up to the sentence being narrated, when one of the ebook's sentences began in the last two minutes
 * of this audio chapter. A sentence found in a transcript of OpenAI's counts once it must have begun: its words have no
 * times but their piece's, so it may start as much later as a piece is long.
 */
async function atSentence(
  db: Db,
  audiobookId: string,
  { ebook, pages, map }: Pair,
  chapter: AudiobookChapterRow,
  at: ListeningAt,
): Promise<Found | null> {
  const placeMs = chapter.startMs + at.ms
  const [clip] = await db<PlacedClip[]>`
    select c.ebook_chapter as "ebookChapter", c.page, c.start_offset as start, c.end_offset as "end",
      c.start_ms as "startMs", c.end_ms as "endMs"
    from user_book_overlay_clips c left join audio_transcripts t on t.book_id = c.book_id
    where c.book_id = ${audiobookId} and c.file_n = ${chapter.fileN} and c.ebook_chapter is not null
      and c.start_ms >= ${Math.max(chapter.startMs, placeMs - SENTENCE_HOLDS_MS)}
      and c.start_ms + case when c.aligned and t.source = 'openai' then ${PIECE_MS.untimed}::int else 0 end < ${placeMs}
    order by c.start_ms desc, c.seq desc limit 1`
  if (!clip) return null
  const content = await ebook.textBook.content()
  const pageIndex = pages.findIndex((page) => page.chapterIndex === clip.ebookChapter && page.page === clip.page)
  const html = content.kind === 'chapter' && content.chapters[clip.ebookChapter]?.pages[clip.page - 1]
  const speech = await ebook.textBook.speechChapter(clip.ebookChapter)
  const page = speech?.chapter.pages[clip.page - 1]
  if (pageIndex < 0 || !page || !html) return null
  const heardTo = clipHeardTo(page, clip, placeMs, ebook.textBook.language)
  /** The sentence itself is being heard, whatever the matches say of its chapter. */
  const later = readLater(map, at.episode)
  later.delete(clip.ebookChapter)
  const text = without(textUpTo(ebook.text, pageIndex, html, heardTo), later)
  return hasText(text) ? { basis: 'sentence', book: { found: ebook.found, text }, pageIndex } : null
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

/**
 * The paired ebook up to the last page that ends before a cautious estimate of the place, from the chapters matched.
 * Matches that may be the reader's own may also be left from a transcript's sentence times, which say less, so it is
 * the earlier of the places with them and without them. What a narrator doesn't read at the end isn't counted.
 */
function byChapter(
  { ebook, pages, map }: Pair,
  chapters: readonly AudiobookChapterRow[],
  at: ListeningAt,
): Found | null {
  const chars = ebook.text.chapters.map(() => 0)
  const ends = pages.map(({ chapterIndex, text }) => {
    const end = (chars[chapterIndex] ?? 0) + text.length
    chars[chapterIndex] = end
    return end
  })
  const audio = chapters.map((chapter) => chapter.durationMs)
  const narrated = backMatterFrom(ebook.text.chapters)
  const sizes = chars.map((size, chapter) => (chapter < narrated ? size : 0))
  const [place] = [false, true]
    .flatMap((titlesOnly) => {
      const sure = sureMatches(chapters, ebook.text.chapters, map, titlesOnly)
      return estimatePlace(audio, map, sizes, at, sure) ?? []
    })
    .sort((a, b) => a.chapter - b.chapter || a.chars - b.chars)
  if (!place) return null
  const pageIndex = pages.findLastIndex(
    ({ chapterIndex }, i) =>
      chapterIndex < place.chapter || (chapterIndex === place.chapter && (ends[i] ?? 0) <= place.chars),
  )
  if (pageIndex < 0) return null
  const heard = { ...ebook.text, pages: ebook.text.pages.slice(0, pageIndex + 1) }
  const text = without(heard, readLater(map, at.episode))
  return hasText(text) ? { basis: 'chapter', book: { found: ebook.found, text }, pageIndex } : null
}

/**
 * Finds the best listening basis at `at`, in precedence order: paired sentence, audiobook transcript, or paired chapter
 * estimate. Returns `'silent'` when the transcript is ready before `at` with no words yet and no chapter estimate
 * applies.
 */
async function resolveListeningBasis(
  db: Db,
  heard: { id: string; language: string; found: AskBook['found'] },
  pair: Pair | null,
  chapters: readonly AudiobookChapterRow[],
  chapter: AudiobookChapterRow,
  at: ListeningAt,
): Promise<Found | 'silent' | null> {
  if (pair) {
    const sentence = await atSentence(db, heard.id, pair, chapter, at)
    if (sentence) return sentence
  }
  const transcribed = await inTranscript(db, heard, chapters, chapter, at)
  if (transcribed && transcribed !== 'silent') return transcribed
  if (pair) {
    const estimated = byChapter(pair, chapters, at)
    if (estimated) return estimated
  }
  return transcribed === 'silent' ? 'silent' : null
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
  const matched = await chapterMap(db, userId, audiobookId)
  const ebook = matched && (await openAskBook(db, userId, matched.ebookSlug))
  const pair: Pair | null = ebook && { ebook, pages: await ebook.textBook.pages(), map: matched.map }

  const heard = { id: audiobookId, language: audiobook.language, found: audiobook }
  const resolved = await resolveListeningBasis(db, heard, pair, chapters, chapter, at)
  if (resolved && resolved !== 'silent')
    return {
      ...resolved,
      where: `${placeClock(at.ms)} into audio chapter ${chapter.position}, “${chapter.title}”`,
      language: (resolved.basis !== 'transcript' && ebook ? ebook.textBook : audiobook).language,
      conversation: ebook ? ebook.found.slug : slug,
    }
  if (resolved === 'silent' || pair?.map.some((match) => match !== null)) return { problem: 'too_early' }
  const transcript = await transcriptView(db, userId, audiobookId)
  return transcript?.state === 'waiting'
    ? { problem: 'transcribing', done: transcript.done, pieces: transcript.pieces }
    : { problem: 'no_text', paired: pair !== null }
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
    if (place.problem === 'no_text') return { state: 'no_text', paired: place.paired }
    return { state: place.problem === 'not_found' ? 'unavailable' : place.problem }
  })
}
