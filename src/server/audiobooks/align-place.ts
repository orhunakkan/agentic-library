import '@tanstack/react-start/server-only'
import { setImmediate } from 'node:timers/promises'
import { alignSentences } from '../../shared/audiobooks/align.ts'
import { chapterMapFrom, isClipText, MAX_OVERLAY_CLIPS } from '../../shared/audiobooks/overlay.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { utterances } from '../../shared/read-aloud/sentences.ts'
import type { SpeechPageText } from '../../shared/read-aloud/speech-text.ts'
import { openTextBook } from '../books/book.ts'
import type { Db, Pool } from '../db.ts'
import { audioWindows } from './overlay-place.ts'
import { transcriptWords } from './transcripts.ts'

/** How long matching goes on before it lets the server answer others. */
const SLICE_MS = 15

/** A pause that lets others in once a slice is up, and costs nothing before. */
export function slices(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < SLICE_MS) return
    await setImmediate()
    since = performance.now()
  }
}

/** A sentence of the ebook: what is said for it, and where its text is. */
interface PlacedSentence {
  say: string
  text: string
  chapter: number
  page: number
  start: number
  end: number
}

/** A page's spoken sentences, excluding code blocks and text too short to form a clip. */
function pageSentences(page: SpeechPageText, language: string, chapter: number, pageNumber: number): PlacedSentence[] {
  return utterances(page, language).flatMap(({ start, end, say, kind }) => {
    const text = page.text.slice(start, end)
    return kind !== 'code' && isClipText(text) ? [{ say, text, chapter, page: pageNumber, start, end }] : []
  })
}

/**
 * The ebook's sentences in order, as read aloud marks them: headings too, and code, which a narrator doesn't read out,
 * left out. None when the ebook can't be opened.
 */
async function sentencesOf(
  db: Db,
  userId: number,
  ebookId: string,
  pause: () => Promise<void>,
): Promise<PlacedSentence[]> {
  const book = await openTextBook(db, userId, privateBookSlug(ebookId))
  if (!book) return []
  const sentences: PlacedSentence[] = []
  for (let chapter = 0; ; chapter++) {
    const loaded = await book.speechChapter(chapter)
    if (!loaded) return sentences
    for (const [i, page] of loaded.chapter.pages.entries()) {
      await pause()
      sentences.push(...pageSentences(page, loaded.book.language, chapter, i + 1))
    }
  }
}

/** What an audiobook's transcript was made in, to tell it from one deleted and started again while it was matched. */
async function finishedTranscript(db: Db, audiobookId: string): Promise<Date | null> {
  const [transcript] = await db<{ created_at: Date }[]>`
    select created_at from audio_transcripts t where book_id = ${audiobookId} and state = 'done'
      and not exists (select 1 from user_book_overlay_clips c where c.book_id = t.book_id and not c.aligned)`
  return transcript?.created_at ?? null
}

/**
 * Finds the paired ebook's sentences in the reader's audiobook's transcript, and stores when each is read as the
 * audiobook's clips, in place of those found before, with how many were found and the chapters they show to go
 * together. Matching a long book takes a while, so it is done first and stored in one transaction, only if the two are
 * still paired and the transcript is the same one. Null when nothing was stored: there is no finished transcript, the
 * audiobook has a narrated EPUB's own clips, or any of that changed meanwhile.
 */
export async function alignAudiobook(
  pool: Pool,
  userId: number,
  audiobookId: string,
  ebookId: string,
): Promise<{ matched: number; sentences: number } | null> {
  const made = await finishedTranscript(pool, audiobookId)
  if (!made) return null
  const pause = slices()
  const sentences = await sentencesOf(pool, userId, ebookId, pause)
  const words = (await transcriptWords(pool, audiobookId)).flatMap(({ fileN, words }) =>
    words.map((word) => ({ ...word, fileN })),
  )
  const times = await alignSentences(
    sentences.map((sentence) => sentence.say),
    words,
    pause,
  )
  const clips = sentences
    .flatMap((sentence, i) => {
      const time = times[i]
      return time ? [{ ...sentence, ...time }] : []
    })
    .slice(0, MAX_OVERLAY_CLIPS)
  const map = chapterMapFrom(
    await audioWindows(pool, audiobookId),
    clips.map((clip) => ({ ...clip, ebookChapter: clip.chapter })),
  )

  return pool.begin(async (tx) => {
    const paired = await tx`
      select 1 from user_books where id = ${audiobookId} and user_id = ${userId} and ebook_id = ${ebookId} for update`
    if (!paired.length || (await finishedTranscript(tx, audiobookId))?.getTime() !== made.getTime()) return null
    await tx`delete from user_book_overlay_clips where book_id = ${audiobookId}`
    await tx`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text, ebook_chapter, page,
        start_offset, end_offset, aligned)
      select ${audiobookId}, m.i - 1, m.file_n, m.start_ms, m.end_ms, m.text, m.chapter, m.page, m.start_offset,
        m.end_offset, true
      from unnest(
        ${clips.map((clip) => clip.fileN)}::int[],
        ${clips.map((clip) => clip.startMs)}::int[],
        ${clips.map((clip) => clip.endMs)}::int[],
        ${clips.map((clip) => clip.text)}::text[],
        ${clips.map((clip) => clip.chapter)}::int[],
        ${clips.map((clip) => clip.page)}::int[],
        ${clips.map((clip) => clip.start)}::int[],
        ${clips.map((clip) => clip.end)}::int[]
      ) with ordinality as m (file_n, start_ms, end_ms, text, chapter, page, start_offset, end_offset, i)`
    await tx`
      update audio_transcripts set matched = ${clips.length}, sentences = ${sentences.length}
      where book_id = ${audiobookId}`
    /** Only the chapters that were found: the others keep the match of their titles, or the reader's own. */
    await tx`
      update user_book_audio_chapters c set ebook_chapter = m.chapter
      from unnest(${map as number[]}::int[]) with ordinality as m (chapter, p)
      where c.book_id = ${audiobookId} and c.position = m.p and m.chapter is not null`
    return { matched: clips.length, sentences: sentences.length }
  })
}
