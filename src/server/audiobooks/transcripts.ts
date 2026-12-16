import '@tanstack/react-start/server-only'
import type {
  TranscribeProblem,
  TranscriptRefusal,
  TranscriptSource,
  TranscriptView,
} from '../../shared/audiobooks/transcript.ts'
import { canUse } from '../api-keys.ts'
import { recordEvent } from '../audit.ts'
import { getConfig } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { retryAtLocked } from '../quota.ts'
import { planPieces } from './pieces.ts'
import { PIECE_MS, type TimedWord, type TranscribeTarget } from './transcribe.ts'

/** The longest audiobook that is transcribed, in all its files: longer than nearly any single book. */
export const MAX_TRANSCRIBED_MS = 60 * 60 * 60 * 1000

/**
 * What the reader's transcripts from `source` are made with now, or null when it isn't set up: no transcription server
 * on this Folio, or no OpenAI key on the reader's account.
 */
export async function targetFor(db: Db, userId: number, source: TranscriptSource): Promise<TranscribeTarget | null> {
  if (source === 'openai')
    return (await canUse(db, userId, 'openai')) ? { source, model: 'gpt-transcribe', timed: false } : null
  const { transcription } = getConfig()
  return transcription && { source, ...transcription, timed: true }
}

/** The two-letter code a book's language tag begins with, such as `en` of `en-GB`, or null. */
const languageOf = (tag: string) => /^([a-z]{2})(?:-|$)/i.exec(tag)?.[1]?.toLowerCase() ?? null

/**
 * The reader's ready audiobook, locked so nothing else starts, stops or pairs it meanwhile, after the reader's own row,
 * the order pairing takes them in.
 */
async function lockedAudiobook(tx: Db, userId: number, bookId: string): Promise<{ language: string } | null> {
  await tx`select id from users where id = ${userId} for update`
  const [book] = await tx<{ language: string }[]>`
    select language from user_books
    where id = ${bookId} and user_id = ${userId} and status = 'ready' and format = 'audio'
    for update`
  return book ?? null
}

/** Counts a start or a resume toward the day's limit, which it is refused past. */
async function refusedByLimit(tx: Db, userId: number): Promise<boolean> {
  return (await retryAtLocked(tx, userId, 'transcript', new Date())) !== null
}

/**
 * Starts a transcript of the reader's ready audiobook: its pieces are planned and it waits its turn. Refused when it
 * has one already, came from a narrated EPUB with timings of its own, is too long, or `source` isn't set up.
 */
export function startTranscript(
  pool: Pool,
  userId: number,
  bookId: string,
  source: TranscriptSource,
  ip: string | null = null,
): Promise<'ok' | TranscriptRefusal> {
  return pool.begin(async (tx): Promise<'ok' | TranscriptRefusal> => {
    const book = await lockedAudiobook(tx, userId, bookId)
    if (!book) return 'missing'
    if ((await tx`select 1 from audio_transcripts where book_id = ${bookId}`).length) return 'exists'
    const narrated = await tx`
      select 1 from user_book_overlay_clips where book_id = ${bookId} and not aligned limit 1`
    if (narrated.length) return 'narrated'
    const files = await tx<{ n: number; durationMs: number }[]>`
      select n, duration_ms as "durationMs" from user_book_audio_files where book_id = ${bookId} order by n`
    if (files.reduce((sum, file) => sum + file.durationMs, 0) > MAX_TRANSCRIBED_MS) return 'too_long'
    const target = await targetFor(tx, userId, source)
    if (!target) return 'no_source'
    if (await refusedByLimit(tx, userId)) return 'limit'
    const pieces = planPieces(files, target.timed ? PIECE_MS.timed : PIECE_MS.untimed)
    await tx`
      insert into audio_transcripts (book_id, source, model, language)
      values (${bookId}, ${source}, ${target.model}, ${languageOf(book.language)})`
    await tx`
      insert into audio_transcript_pieces (book_id, seq, file_n, start_ms, end_ms)
      select ${bookId}, p.seq, p.file_n, p.start_ms, p.end_ms
      from unnest(
        ${pieces.map((piece) => piece.seq)}::int[],
        ${pieces.map((piece) => piece.fileN)}::int[],
        ${pieces.map((piece) => piece.startMs)}::int[],
        ${pieces.map((piece) => piece.endMs)}::int[]
      ) as p (seq, file_n, start_ms, end_ms)`
    const detail = { bookId, source, model: target.model, pieces: pieces.length }
    await recordEvent(tx, 'book.transcript_started', { userId, ip, detail })
    return 'ok'
  })
}

/** How a transcript ended: whole, given up after a problem, or stopped by the reader. */
export type TranscriptOutcome = 'done' | 'failed' | 'stopped'

/** Records in the reader's activity how their transcript ended, with how many of its pieces were done. */
export async function recordEnd(
  db: Db,
  userId: number,
  bookId: string,
  outcome: TranscriptOutcome,
  problem: TranscribeProblem | null = null,
): Promise<void> {
  const [ended] = await db<{ source: string; model: string; pieces: number; done: number }[]>`
    select t.source, t.model, count(p.seq)::int as pieces, count(p.done_at)::int as done
    from audio_transcripts t left join audio_transcript_pieces p on p.book_id = t.book_id
    where t.book_id = ${bookId} group by t.book_id`
  if (!ended) return
  const detail = { bookId, ...ended, outcome, ...(problem ? { problem } : {}) }
  await recordEvent(db, 'book.transcript_ended', { userId, detail })
}

/** Stops the transcript of the reader's audiobook, keeping what is done; 'changed' when none is under way. */
export function stopTranscript(pool: Pool, userId: number, bookId: string): Promise<'ok' | 'missing' | 'changed'> {
  return pool.begin(async (tx) => {
    if (!(await lockedAudiobook(tx, userId, bookId))) return 'missing'
    const stopped = await tx`
      update audio_transcripts set state = 'stopped', problem = null, lease = null, leased_until = null
      where book_id = ${bookId} and state = 'waiting' returning 1`
    if (!stopped.length) return 'changed'
    await recordEnd(tx, userId, bookId, 'stopped')
    return 'ok'
  })
}

/**
 * Goes on with a transcript that was stopped or failed, with the source it began with, as that is set up now. The
 * pieces done are kept, so none is sent, or paid for, twice.
 */
export function resumeTranscript(
  pool: Pool,
  userId: number,
  bookId: string,
  ip: string | null = null,
): Promise<'ok' | TranscriptRefusal> {
  return pool.begin(async (tx): Promise<'ok' | TranscriptRefusal> => {
    if (!(await lockedAudiobook(tx, userId, bookId))) return 'missing'
    const [transcript] = await tx<{ source: TranscriptSource }[]>`
      select source from audio_transcripts where book_id = ${bookId} and state in ('stopped', 'failed')`
    if (!transcript) return 'changed'
    const target = await targetFor(tx, userId, transcript.source)
    if (!target) return 'no_source'
    if (await refusedByLimit(tx, userId)) return 'limit'
    await tx`
      update audio_transcripts set state = 'waiting', model = ${target.model}, problem = null, attempts = 0,
        next_attempt_at = now()
      where book_id = ${bookId}`
    const [left] = await tx<{ pieces: number }[]>`
      select count(*)::int as pieces from audio_transcript_pieces where book_id = ${bookId} and done_at is null`
    const detail = { bookId, source: transcript.source, model: target.model, pieces: left?.pieces, resumed: true }
    await recordEvent(tx, 'book.transcript_started', { userId, ip, detail })
    return 'ok'
  })
}

/** Deletes the transcript of the reader's audiobook and the marks made from it; 'changed' when it has none. */
export function deleteTranscript(pool: Pool, userId: number, bookId: string): Promise<'ok' | 'missing' | 'changed'> {
  return pool.begin(async (tx) => {
    if (!(await lockedAudiobook(tx, userId, bookId))) return 'missing'
    const deleted = await tx`delete from audio_transcripts where book_id = ${bookId} returning 1`
    if (!deleted.length) return 'changed'
    await tx`delete from user_book_overlay_clips where book_id = ${bookId} and aligned`
    return 'ok'
  })
}

interface TranscriptRow {
  state: Exclude<TranscriptView['state'], 'none'>
  source: TranscriptSource
  done: number
  pieces: number
  problem: TranscribeProblem | null
  matched: number | null
  sentences: number | null
}

/**
 * The transcript of the reader's ready audiobook as its page shows it: how far it got, or what could make one. Null
 * when the reader has no such audiobook, or it has a narrated EPUB's own timings.
 */
export async function transcriptView(db: Db, userId: number, bookId: string): Promise<TranscriptView | null> {
  const [audiobook] = await db<{ narrated: boolean }[]>`
    select exists (select 1 from user_book_overlay_clips c where c.book_id = b.id and not c.aligned) as narrated
    from user_books b
    where b.id = ${bookId} and b.user_id = ${userId} and b.status = 'ready' and b.format = 'audio'`
  if (!audiobook || audiobook.narrated) return null
  const [row] = await db<TranscriptRow[]>`
    select t.state, t.source, t.problem, t.matched, t.sentences, count(p.seq)::int as pieces,
      count(p.done_at)::int as done
    from audio_transcripts t left join audio_transcript_pieces p on p.book_id = t.book_id
    where t.book_id = ${bookId} group by t.book_id`
  if (!row) {
    const targets = await Promise.all([targetFor(db, userId, 'server'), targetFor(db, userId, 'openai')])
    return { state: 'none', sources: targets.flatMap((target) => (target ? [target.source] : [])) }
  }
  const { matched, sentences, ...transcript } = row
  return { ...transcript, marks: matched === null || sentences === null ? null : { matched, sentences } }
}

/** A stretch of an audio file and the words said in it, none until it is done. */
export interface TranscriptPiece {
  fileN: number
  startMs: number
  endMs: number
  done: boolean
  /** Whether its words have times of their own; OpenAI's are shared out over the piece. */
  timed: boolean
  words: TimedWord[]
}

/** An audiobook's transcript so far, in the order of its audio; empty when it has none. */
export async function transcriptWords(db: Db, bookId: string): Promise<TranscriptPiece[]> {
  const rows = await db<
    {
      fileN: number
      startMs: number
      endMs: number
      done: boolean
      timed: boolean
      words: string[]
      starts: number[]
      ends: number[]
    }[]
  >`
    select p.file_n as "fileN", p.start_ms as "startMs", p.end_ms as "endMs", p.done_at is not null as done,
      t.source = 'server' as timed, p.words, p.starts_ms as starts, p.ends_ms as ends
    from audio_transcript_pieces p join audio_transcripts t on t.book_id = p.book_id
    where p.book_id = ${bookId} order by p.seq`
  return rows.map(({ words, starts, ends, ...piece }) => ({
    ...piece,
    words: words.map((text, i) => ({ text, startMs: starts[i] as number, endMs: ends[i] as number })),
  }))
}
