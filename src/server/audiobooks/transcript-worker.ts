import '@tanstack/react-start/server-only'
import type { AudioFileType } from '../../shared/audiobooks/limits.ts'
import type { TranscribeProblem, TranscriptSource } from '../../shared/audiobooks/transcript.ts'
import { withOptionalKey } from '../api-keys.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { logError } from '../redact.ts'
import { requestContext } from '../request-context.ts'
import { alignAudiobook } from './align-place.ts'
import { audiobooksDir, audioPath } from './files.ts'
import { pairedEbook } from './pairing.ts'
import { type Cutter, openCutter } from './pieces.ts'
import { type MediaType, typeOfMedia } from './store.ts'
import { failure, type ReadyPiece, SEAM_MS, type TranscribeAnswer, transcribePiece } from './transcribe.ts'
import { recordEnd, targetFor } from './transcripts.ts'
import { UnreadableAudio } from './unreadable-audio.ts'

/** How long a process holds a job without renewing it: one that died lets it go after this. */
const LEASE_MS = 2 * 60_000
const RENEW_MS = 30_000

/** How many pieces are sent at once: the operator's server works on one at a time, and OpenAI takes more. */
const AT_ONCE: Record<TranscriptSource, number> = { server: 1, openai: 4 }
const SOURCES: readonly TranscriptSource[] = ['server', 'openai']

const MINUTE = 60
const HOUR = 60 * MINUTE
/** How long after each failed try in a row the next one comes. The job fails at the one after the last. */
const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR]

export interface WorkOptions {
  leaseMs?: number
  renewMs?: number
  /** Aborts when the process is asked to stop: the work under way is given back, for another process to take at once. */
  stopping?: AbortSignal
}

/** A transcript this process is working on, under its lease. */
interface Job {
  bookId: string
  userId: number
  source: TranscriptSource
  language: string | null
  lease: string
}

/** A piece not done yet, and the file it is cut from. */
interface DuePiece {
  seq: number
  fileN: number
  startMs: number
  endMs: number
  mediaType: MediaType
  durationMs: number
}

/**
 * Takes the job that has waited longest, so readers take turns, piece by piece. A disabled account's wait. Only one
 * job is ever with the operator's server, whichever process took it, as it works on one piece at a time and a second
 * would only wait there: the advisory lock keeps two processes from both finding it free.
 */
function claim(db: Pool, source: TranscriptSource, leaseMs: number): Promise<Job | null> {
  return db.begin(async (tx): Promise<Job | null> => {
    if (source === 'server') {
      const [lock] = await tx<{ free: boolean }[]>`
        select pg_try_advisory_xact_lock(hashtext('folio.transcripts.server')) as free`
      if (!lock?.free) return null
      const busy = await tx`
        select 1 from audio_transcripts where source = 'server' and state = 'waiting' and leased_until > now() limit 1`
      if (busy.length) return null
    }
    const [job] = await tx<{ book_id: string; user_id: string; language: string | null; lease: string }[]>`
      with due as (
        select t.book_id, b.user_id from audio_transcripts t
        join user_books b on b.id = t.book_id
        join users u on u.id = b.user_id and u.disabled_at is null
        where t.state = 'waiting' and t.source = ${source} and t.next_attempt_at <= now()
          and (t.leased_until is null or t.leased_until <= now())
        order by t.next_attempt_at, t.book_id limit 1
        for update of t skip locked)
      update audio_transcripts t
      set lease = gen_random_uuid(), leased_until = now() + make_interval(secs => ${leaseMs / 1000})
      from due where t.book_id = due.book_id
      returning t.book_id, due.user_id, t.language, t.lease`
    if (!job) return null
    return { bookId: job.book_id, userId: Number(job.user_id), source, language: job.language, lease: job.lease }
  }) as Promise<Job | null>
}

/** The job's row while its lease is this process's own; any other has been stopped, deleted or taken over. */
const ownJob = (db: Db, { bookId, lease }: Job) => db`book_id = ${bookId} and lease = ${lease} and state = 'waiting'`

/**
 * Runs `work` while renewing the job's lease. A renewal that finds it gone stops the work through the signal, and so
 * does one that can't reach the database for as long as the lease lasts, since another process may have the job by then,
 * and this process stopping.
 */
async function underLease<T>(
  db: Db,
  job: Job,
  { leaseMs = LEASE_MS, renewMs = RENEW_MS, stopping }: WorkOptions,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const lost = new AbortController()
  let renewedAt = Date.now()
  const renew = async () => {
    try {
      const renewed = await db`
        update audio_transcripts set leased_until = now() + make_interval(secs => ${leaseMs / 1000})
        where ${ownJob(db, job)} returning 1`
      if (renewed.length) renewedAt = Date.now()
      else lost.abort()
    } catch (error) {
      logError('transcript lease', error)
      if (Date.now() - renewedAt >= leaseMs) lost.abort()
    }
  }
  const timer = setInterval(renew, renewMs)
  timer.unref()
  try {
    return await work(stopping ? AbortSignal.any([lost.signal, stopping]) : lost.signal)
  } finally {
    clearInterval(timer)
  }
}

/** How many files stay open: readers take turns, so a few jobs each come back to their own. */
const KEPT_OPEN = 3

/**
 * Keeps the files cut last open, as opening one reads its index and a job cuts hundreds of pieces from it. The one used
 * longest ago is closed for another.
 */
function keptCutter() {
  const open = new Map<string, Cutter>()
  return {
    close: async () => {
      const cutters = [...open.values()]
      open.clear()
      await Promise.all(cutters.map((cutter) => cutter.close()))
    },
    for: async (path: string, type: AudioFileType): Promise<Cutter> => {
      const kept = open.get(path)
      open.delete(path)
      const [oldest] = open
      if (!kept && oldest && open.size >= KEPT_OPEN) {
        open.delete(oldest[0])
        await oldest[1].close()
      }
      const cutter = kept ?? (await openCutter(path, type))
      open.set(path, cutter)
      return cutter
    },
  }
}
type KeptCutter = ReturnType<typeof keptCutter>

const duePieces = (db: Db, { bookId, source }: Job) => db<DuePiece[]>`
  select p.seq, p.file_n as "fileN", p.start_ms as "startMs", p.end_ms as "endMs", f.media_type as "mediaType",
    f.duration_ms as "durationMs"
  from audio_transcript_pieces p join user_book_audio_files f on f.book_id = p.book_id and f.n = p.file_n
  where p.book_id = ${bookId} and p.done_at is null order by p.seq limit ${AT_ONCE[source]}`

/** Stores a piece's words, while the job is still this process's, and starts the count of failed tries over. */
async function storePiece(
  db: Db,
  job: Job,
  seq: number,
  words: readonly { text: string; startMs: number; endMs: number }[],
) {
  await db`
    with own as (
      update audio_transcripts set attempts = 0, problem = null where ${ownJob(db, job)} returning book_id)
    update audio_transcript_pieces p set done_at = now(),
      words = ${words.map((word) => word.text)}::text[],
      starts_ms = ${words.map((word) => word.startMs)}::int[],
      ends_ms = ${words.map((word) => word.endMs)}::int[]
    from own where p.book_id = own.book_id and p.seq = ${seq}`
}

/** Why a file couldn't be cut: it is gone, it makes no sense, or something that may pass. */
function cutFailure(error: unknown): TranscribeAnswer {
  logError('transcript audio', error)
  if (error instanceof UnreadableAudio) return failure('bad_audio')
  return failure(error instanceof Error && 'code' in error && error.code === 'ENOENT' ? 'file_missing' : 'failed')
}

/** Cuts the pieces one after another, with the seams when the answer has times, or answers why one couldn't be. */
async function cutPieces(
  cutters: KeptCutter,
  root: string,
  job: Job,
  pieces: readonly DuePiece[],
  timed: boolean,
): Promise<(ReadyPiece & { seq: number })[] | TranscribeAnswer> {
  const seam = timed ? SEAM_MS : 0
  const ready: (ReadyPiece & { seq: number })[] = []
  try {
    for (const { seq, fileN, startMs, endMs, mediaType, durationMs } of pieces) {
      const type = typeOfMedia(mediaType)
      const cutter = await cutters.for(audioPath(root, job.userId, job.bookId, fileN, type), type)
      const cutToMs = Math.min(durationMs, endMs + seam)
      ready.push({ seq, startMs, endMs, cut: await cutter.cut(Math.max(0, startMs - seam), cutToMs), cutToMs })
    }
  } catch (error) {
    return cutFailure(error)
  }
  return ready
}

/** What a turn at a job came to: pieces stored, none left to do, a failed try, or cut short by the signal. */
type Turn = 'stored' | 'finished' | 'cut short' | { problem: TranscribeProblem; retry: boolean }

/** Does the next piece of a job, or the next few at once for OpenAI, and stores each as it comes back. */
async function takeTurn(db: Pool, job: Job, root: string, cutters: KeptCutter, signal: AbortSignal): Promise<Turn> {
  const pieces = await duePieces(db, job)
  if (!pieces.length) return 'finished'
  const target = await targetFor(db, job.userId, job.source)
  if (!target) return { problem: 'no_key', retry: false }
  const ready = await cutPieces(cutters, root, job, pieces, target.timed)
  if (!Array.isArray(ready)) return ready.ok ? 'stored' : ready
  /** Asked once more, as the next renewal may be half a minute off: nothing is sent that the reader has stopped. */
  if (!(await db`select 1 from audio_transcripts where ${ownJob(db, job)}`).length) return 'cut short'
  const sendAll = (key: string | null) =>
    Promise.all(
      ready.map(async ({ seq, ...piece }) => {
        const answer = await transcribePiece(target, piece, job.language, key, signal)
        if (answer.ok) await storePiece(db, job, seq, answer.words)
        return answer
      }),
    )
  const answers = await (target.source === 'openai'
    ? withOptionalKey(job.userId, 'openai', sendAll, db)
    : sendAll(null))
  if (signal.aborted) return 'cut short'
  const failures = answers.filter((answer) => !answer.ok)
  return failures.find((answer) => !answer.retry) ?? failures[0] ?? 'stored'
}

/** Gives the job back, if it is still this process's, for a turn after every other reader's that is due. */
const release = (db: Db, job: Job) => db`
  update audio_transcripts set lease = null, leased_until = null, next_attempt_at = now() where ${ownJob(db, job)}`

/** Ends the job and records it in the reader's activity; false when it was stopped, deleted or taken over meanwhile. */
async function end(db: Db, job: Job, outcome: 'done' | 'failed', problem: TranscribeProblem | null): Promise<boolean> {
  const ended = await db`
    update audio_transcripts set state = ${outcome}, problem = ${problem}, lease = null, leased_until = null,
      finished_at = now()
    where ${ownJob(db, job)} returning 1`
  if (!ended.length) return false
  /**
   * Not in one transaction: the event locks the reader's row, which stopping a transcript locks first. The job has ended
   * either way, so failing to record it keeps nothing after it from being done.
   */
  await recordEnd(db, job.userId, job.bookId, outcome, problem).catch((error: unknown) =>
    logError('transcript end', error),
  )
  return true
}

/**
 * Ends a job whose every piece is done, and marks the sentences of the ebook the audiobook is paired with, if any. That
 * failing leaves the transcript done: matching the books again tries it once more.
 */
async function finish(db: Pool, job: Job): Promise<void> {
  if (!(await end(db, job, 'done', null))) return
  try {
    const ebook = await pairedEbook(db, job.userId, job.bookId)
    if (ebook) await alignAudiobook(db, job.userId, job.bookId, ebook.id)
  } catch (error) {
    logError('transcript marks', error)
  }
}

/** Puts a failed try off for longer each time, or fails the job when it can't pass or has been tried enough. */
async function fail(db: Db, job: Job, { problem, retry }: { problem: TranscribeProblem; retry: boolean }) {
  if (retry) {
    const put = await db`
      update audio_transcripts set attempts = attempts + 1, problem = ${problem}, lease = null, leased_until = null,
        next_attempt_at = now() + make_interval(secs => (${RETRY_AFTER}::int[])[attempts + 1])
      where ${ownJob(db, job)} and attempts < ${RETRY_AFTER.length} returning 1`
    if (put.length) return
  }
  await end(db, job, 'failed', problem)
}

/** Takes turns at the jobs of one source until none is due. */
async function work(db: Pool, source: TranscriptSource, root: string, options: WorkOptions): Promise<void> {
  const cutters = keptCutter()
  try {
    while (!options.stopping?.aborted) {
      const job = await claim(db, source, options.leaseMs ?? LEASE_MS)
      if (!job) return
      let turn: Turn
      try {
        turn = await underLease(db, job, options, (signal) => takeTurn(db, job, root, cutters, signal))
      } catch (error) {
        logError('transcript', error)
        turn = { problem: 'failed', retry: true }
      }
      if (turn === 'finished') await finish(db, job)
      else if (turn === 'stored' || turn === 'cut short') await release(db, job)
      else await fail(db, job, turn)
    }
  } finally {
    await cutters.close()
  }
}

/**
 * Transcribes what is due, in one loop for each source, so a slow server doesn't hold up OpenAI, and ends when nothing
 * is. Without the audiobooks folder there is nothing to cut, so every job waits for it.
 */
export async function workTranscripts(db: Pool, options: WorkOptions = {}): Promise<void> {
  const root = await audiobooksDir()
  if (root) await Promise.all(SOURCES.map((source) => work(db, source, root, options)))
}

/**
 * The sources whose loop is running in this process, and whether it was woken again meanwhile. Two processes: safe, as
 * each job is leased in Postgres, which decides who works on it, and only one is with the operator's server at a time.
 */
const running = new Map<TranscriptSource, { again: boolean }>()

/**
 * Starts the loops this process isn't running, and returns at once. One woken while it runs looks once more before it
 * ends, so a job that came just as it found nothing isn't left for the next minute's task. Errors are logged.
 *
 * A loop stops when the process is asked to: the server then waits for what is left to end, which a call that may take
 * minutes, and the jobs after it, would hold up.
 */
export function wakeTranscripts(db: Pool = getDb()): void {
  /** Outside the request that asked, as a loop works on other readers' books too. */
  requestContext.exit(() => {
    for (const source of SOURCES) {
      const current = running.get(source)
      if (current) current.again = true
      else void run(db, source)
    }
  })
}

async function run(db: Pool, source: TranscriptSource): Promise<void> {
  const state = { again: true }
  running.set(source, state)
  const stop = new AbortController()
  const onStop = () => stop.abort()
  for (const asked of ['SIGTERM', 'SIGINT'] as const) process.once(asked, onStop)
  try {
    const root = await audiobooksDir()
    while (root && state.again && !stop.signal.aborted) {
      state.again = false
      await work(db, source, root, { stopping: stop.signal })
    }
  } catch (error) {
    logError('transcripts', error)
  } finally {
    for (const asked of ['SIGTERM', 'SIGINT'] as const) process.off(asked, onStop)
    running.delete(source)
  }
}
