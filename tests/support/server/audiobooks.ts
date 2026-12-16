import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Sql } from 'postgres'

/** A ready audiobook of one file, a chapter per length, titled "Chapter 1…n" unless given titles. */
export async function readyAudiobook(
  raw: Sql,
  userId: number,
  lengths: readonly number[] = [60_000, 90_000],
  titles: readonly string[] = lengths.map((_, i) => `Chapter ${i + 1}`),
) {
  const total = lengths.reduce((n, ms) => n + ms, 0)
  const [book] = await raw<{ id: string }[]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, format, audio_ms,
      audio_bytes)
    values (${userId}, 'Heard', 'Ada', 'en', 'ready', ${lengths.length}, now(), 'audio', ${total}, 1000)
    returning id`
  const id = book?.id as string
  await raw`
    insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
    values (${id}, 1, 'audio/mp4', 1000, 1000, ${Math.max(1000, total)})`
  let start = 0
  for (const [i, ms] of lengths.entries()) {
    await raw`
      insert into user_book_audio_chapters (book_id, position, title, file_n, start_ms, duration_ms)
      values (${id}, ${i + 1}, ${titles[i] ?? `Chapter ${i + 1}`}, 1, ${start}, ${ms})`
    start += ms
  }
  return id
}

export interface EbookRow {
  title?: string
  author?: string
  uploading?: boolean
  articleUrl?: string | null
  /** Its chapters' titles, each one page long, slugged "one", "two"…; one "Chapter one" if not given. */
  chapters?: readonly string[]
  /** Each chapter's pages as HTML, by chapter; `<p>Once.</p>` alone for a chapter not given. */
  pages?: readonly (readonly string[])[]
}

const SLUGS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

/** A text book of one chapter unless given more, ready unless asked otherwise, or an article when given its address. */
export async function readyEbook(
  raw: Sql,
  userId: number,
  {
    title = 'Read',
    author = 'Ada',
    uploading = false,
    articleUrl = null,
    chapters = ['Chapter one'],
    pages = [],
  }: EbookRow = {},
) {
  const [book] = await raw<{ id: string }[]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, article_url)
    values (${userId}, ${title}, ${author}, 'en', ${uploading ? 'uploading' : 'ready'}, ${chapters.length},
      ${uploading ? null : new Date()},
      ${articleUrl})
    returning id`
  const id = book?.id as string
  for (const [position, chapter] of chapters.entries())
    await raw`
      insert into user_book_chapters (book_id, position, slug, title, pages)
      values (${id}, ${position}, ${SLUGS[position] ?? `c${position}`}, ${chapter},
        ${raw.json([...(pages[position] ?? ['<p>Once.</p>'])])})`
  return id
}

const MP3 = fileURLToPath(new URL('../../fixtures/audio/chapter-1.mp3', import.meta.url))
/** How long `chapter-1.mp3` is, in milliseconds. */
export const MP3_MS = 10_057

/**
 * A ready audiobook of `count` files with sound in them, in the audiobooks folder `root`: each ten seconds and one
 * chapter long, so each is one piece to transcribe.
 */
export async function audibleAudiobook(raw: Sql, root: string, userId: number, count = 1): Promise<string> {
  const id = await readyAudiobook(raw, userId, [MP3_MS])
  await raw`delete from user_book_audio_files where book_id = ${id}`
  await mkdir(join(root, String(userId), id), { recursive: true })
  for (let n = 1; n <= count; n++) {
    await raw`
      insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
      values (${id}, ${n}, 'audio/mpeg', 27020, 27020, ${MP3_MS})`
    await raw`
      insert into user_book_audio_chapters (book_id, position, title, file_n, start_ms, duration_ms)
      values (${id}, ${n}, ${`Chapter ${n}`}, ${n}, 0, ${MP3_MS})`
    await copyFile(MP3, join(root, String(userId), id, `${n}.mp3`))
  }
  return id
}

const PIECE = 5 * 60_000

/**
 * Gives an audiobook a transcript in five-minute pieces of its first file, each done with these words, half a second
 * apiece from the piece's start, or not done yet for null.
 */
export async function transcribedPieces(
  raw: Sql,
  bookId: string,
  state: 'done' | 'waiting' | 'stopped',
  pieces: readonly (string | null)[],
) {
  await raw`insert into audio_transcripts (book_id, source, model, state) values (${bookId}, 'server', 'base', ${state})`
  for (const [seq, text] of pieces.entries()) {
    const words = text?.split(' ').filter(Boolean) ?? []
    const starts = words.map((_, i) => seq * PIECE + i * 500)
    await raw`
      insert into audio_transcript_pieces (book_id, seq, file_n, start_ms, end_ms, done_at, words, starts_ms, ends_ms)
      values (${bookId}, ${seq}, 1, ${seq * PIECE}, ${(seq + 1) * PIECE}, ${text === null ? null : new Date()},
        ${words}::text[], ${starts}::int[], ${starts.map((ms) => ms + 400)}::int[])`
  }
}
