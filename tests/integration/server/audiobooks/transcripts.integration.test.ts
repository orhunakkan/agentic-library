import { mkdtempSync, rmSync } from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { deleteKey, saveKey } from '~/server/api-keys'
import { openCutter } from '~/server/audiobooks/pieces'
import { postTranscript } from '~/server/audiobooks/transcript-form'
import { wakeTranscripts, workTranscripts } from '~/server/audiobooks/transcript-worker'
import {
  deleteTranscript,
  MAX_TRANSCRIBED_MS,
  resumeTranscript,
  startTranscript,
  stopTranscript,
  targetFor,
  transcriptWords,
} from '~/server/audiobooks/transcripts'
import { recordEvent } from '~/server/audit'
import { handleBookForm } from '~/server/book-details/actions'
import { loadPrivateBookPage } from '~/server/book-details/page'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { TRANSCRIPT_LIMIT } from '~/server/rate-limit'
import { deleteBook } from '~/server/user-books'
import { setDisabled } from '~/server/users'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import {
  answerOpenAiTranscriptions,
  openAiKey,
  openAiStub,
  STUB_OPENAI_KEYS,
  stubOpenAiTranscriptions,
} from '../../../stubs/openai-stub'
import { WHISPER_ANSWER } from '../../../stubs/transcription'
import { audibleAudiobook, MP3_MS, readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { newReader, sessionCookie } from '../../../support/server/users'

/** The real cutter, watched, so a test can see which files are opened and act while one is. */
vi.mock('~/server/audiobooks/pieces', async (original) => {
  const actual = await original<typeof import('~/server/audiobooks/pieces')>()
  return { ...actual, openCutter: vi.fn(actual.openCutter) }
})

const db = () => getDb()
const config = getConfig()
const root = mkdtempSync(join(tmpdir(), 'transcripts-'))

let server: CompatibleStub
beforeAll(async () => {
  server = await startCompatibleStub()
})
afterAll(async () => {
  await server.close()
  await closeDb()
  rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  config.audiobooksDir = root
  config.transcription = { baseUrl: server.base, model: 'base' }
  server.seen.length = 0
  server.transcribe = () => ({ body: WHISPER_ANSWER })
  answerOpenAiTranscriptions(() => ({ body: { text: 'Once upon' } }))
  vi.stubGlobal('fetch', (async (input, init) => openAiStub(new Request(input, init))) as typeof fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

async function reader(files = 1) {
  const { id: userId } = await newReader(db())
  return { userId, bookId: await audibleAudiobook(raw, root, userId, files) }
}

async function openAiReader(files = 1, key = openAiKey()) {
  const made = await reader(files)
  await saveKey(db(), made.userId, 'openai', key)
  return made
}

const job = async (bookId: string) =>
  (
    await raw`
      select state, problem, attempts, lease is not null as held, finished_at is not null as finished
      from audio_transcripts where book_id = ${bookId}`
  ).map((row) => ({ ...row }))[0]
const done = async (bookId: string) => (await transcriptWords(db(), bookId)).map((piece) => piece.done)
const events = async (userId: number) =>
  (await raw`select event, detail from audit_events where user_id = ${userId} order by id`).map((row) => [
    row.event,
    row.detail,
  ])
/** Seconds until the job's next try. */
const waits = async (bookId: string) =>
  Number(
    (
      await raw`select extract(epoch from next_attempt_at - now()) as s from audio_transcripts where book_id = ${bookId}`
    )[0]?.s,
  )
const dueNow = (bookId: string) =>
  raw`update audio_transcripts set next_attempt_at = now() - interval '1 second' where book_id = ${bookId}`

/** A promise, and the function that keeps it. */
function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

describe('starting a transcript', () => {
  it('plans its pieces and records it, then works through them to the end', async () => {
    const { userId, bookId } = await reader(2)
    expect(await startTranscript(db(), userId, bookId, 'server', '203.0.113.5')).toBe('ok')
    expect(await transcriptWords(db(), bookId)).toEqual([
      { fileN: 1, startMs: 0, endMs: MP3_MS, done: false, timed: true, words: [] },
      { fileN: 2, startMs: 0, endMs: MP3_MS, done: false, timed: true, words: [] },
    ])
    await workTranscripts(db())
    expect(await job(bookId)).toEqual({ state: 'done', problem: null, attempts: 0, held: false, finished: true })
    const pieces = await transcriptWords(db(), bookId)
    expect(pieces.map((piece) => [piece.fileN, piece.done, piece.words.length])).toEqual([
      [1, true, 7],
      [2, true, 7],
    ])
    expect(pieces[0]?.words[3]).toEqual({ text: 'stormy', startMs: 1000, endMs: 2600 })
    expect(server.seen).toHaveLength(2)
    const detail = { bookId, source: 'server', model: 'base', pieces: 2 }
    expect(await events(userId)).toEqual([
      ['book.transcript_started', detail],
      ['book.transcript_ended', { ...detail, done: 2, outcome: 'done' }],
    ])
  })

  it('uses the reader’s OpenAI key for shorter pieces, four at once', async () => {
    const { userId, bookId } = await openAiReader(6)
    let open = 0
    let most = 0
    answerOpenAiTranscriptions(async () => {
      most = Math.max(most, ++open)
      await new Promise((resolve) => setTimeout(resolve, 20))
      open--
      return { body: { text: 'Once upon' } }
    })
    expect(await startTranscript(db(), userId, bookId, 'openai')).toBe('ok')
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'done' })
    expect(most).toBe(4)
    expect(stubOpenAiTranscriptions()).toHaveLength(6)
    expect((await transcriptWords(db(), bookId))[5]?.words).toEqual([
      { text: 'Once', startMs: 0, endMs: 5029 },
      { text: 'upon', startMs: 5029, endMs: MP3_MS },
    ])
    expect(server.seen).toEqual([])
  })

  it('cuts a timed piece with a seam, and keeps each side’s own words', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    await raw`update audio_transcript_pieces set end_ms = 5000 where book_id = ${bookId}`
    await raw`
      insert into audio_transcript_pieces (book_id, seq, file_n, start_ms, end_ms)
      values (${bookId}, 1, 1, 5000, ${MP3_MS})`
    const word = (text: string, start: number) => ({ word: text, start, end: start + 1 })
    /** The second piece is cut from 3 s, so the words said at 4 s and 5.5 s are 1 s and 2.5 s into it. */
    const answers = [
      [word('four', 4), word('fives', 5.5)],
      [word('four', 1), word('fives', 2.5)],
    ]
    server.transcribe = () => ({ body: { text: 'x', words: answers.shift() } })
    await workTranscripts(db())
    const pieces = await transcriptWords(db(), bookId)
    expect(pieces.map((piece) => piece.words.map((said) => said.text))).toEqual([['four'], ['fives']])
    expect(pieces[1]?.words[0]?.startMs).toBeGreaterThan(5400)
    expect(pieces[1]?.words[0]?.startMs).toBeLessThan(5600)
  })

  it('refuses another reader’s audiobook, an ebook, and one still uploading', async () => {
    const { userId, bookId } = await reader()
    const { id: otherId } = await newReader(db())
    expect(await startTranscript(db(), otherId, bookId, 'server')).toBe('missing')
    expect(await startTranscript(db(), userId, await readyEbook(raw, userId), 'server')).toBe('missing')
    await raw`update user_books set status = 'uploading' where id = ${bookId}`
    expect(await startTranscript(db(), userId, bookId, 'server')).toBe('missing')
  })

  it('refuses a second one, a narrated EPUB’s audiobook, and one too long', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    expect(await startTranscript(db(), userId, bookId, 'server')).toBe('exists')
    const narrated = await readyAudiobook(raw, userId)
    await raw`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text)
      values (${narrated}, 0, 1, 0, 1000, 'Words.')`
    expect(await startTranscript(db(), userId, narrated, 'server')).toBe('narrated')
    const long = await readyAudiobook(raw, userId)
    await raw`update user_book_audio_files set duration_ms = ${MAX_TRANSCRIBED_MS / 2} where book_id = ${long}`
    await raw`
      insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
      values (${long}, 2, 'audio/mp4', 1000, 1000, ${MAX_TRANSCRIBED_MS / 2 + 1})`
    expect(await startTranscript(db(), userId, long, 'server')).toBe('too_long')
    await raw`update user_book_audio_files set duration_ms = ${MAX_TRANSCRIBED_MS / 2} where book_id = ${long}`
    expect(await startTranscript(db(), userId, long, 'server')).toBe('ok')
  })

  it('refuses a source that isn’t set up, and past the day’s limit, without counting what it refuses', async () => {
    const { userId, bookId } = await reader()
    expect(await startTranscript(db(), userId, bookId, 'openai')).toBe('no_source')
    config.transcription = null
    expect(await startTranscript(db(), userId, bookId, 'server')).toBe('no_source')
    expect(await targetFor(db(), userId, 'server')).toBeNull()
    expect(await events(userId)).toEqual([])
    config.transcription = { baseUrl: server.base, model: 'base' }
    for (let i = 0; i < TRANSCRIPT_LIMIT.max; i++) await recordEvent(raw, 'book.transcript_started', { userId })
    expect(await startTranscript(db(), userId, bookId, 'server')).toBe('limit')
    expect(await job(bookId)).toBeUndefined()
  })

  it('keeps the language a tag begins with, when it has two letters', async () => {
    const { userId, bookId } = await reader()
    const languages = { 'pt-BR': 'pt', EN: 'en', haw: null, 'zh-Hant-TW': 'zh' }
    for (const [tag, language] of Object.entries(languages)) {
      await raw`update user_books set language = ${tag} where id = ${bookId}`
      await startTranscript(db(), userId, bookId, 'server')
      expect((await raw`select language from audio_transcripts`)[0]?.language, tag).toBe(language)
      await deleteTranscript(db(), userId, bookId)
    }
  })
})

describe('working on transcripts', () => {
  it('never sends a piece twice from two processes, and has the server do one at a time', async () => {
    const first = await reader(3)
    const second = await reader(3)
    const paid = await openAiReader(9)
    await startTranscript(db(), first.userId, first.bookId, 'server')
    await startTranscript(db(), second.userId, second.bookId, 'server')
    await startTranscript(db(), paid.userId, paid.bookId, 'openai')
    let open = 0
    let most = 0
    server.transcribe = async () => {
      most = Math.max(most, ++open)
      await new Promise((resolve) => setTimeout(resolve, 10))
      open--
      return { body: WHISPER_ANSWER }
    }
    await Promise.all([workTranscripts(db()), workTranscripts(db())])
    /** The process that found the server busy ended; whichever had it went on to the end. */
    for (const { bookId } of [first, second, paid]) expect(await job(bookId)).toMatchObject({ state: 'done' })
    expect(most).toBe(1)
    expect(server.seen).toHaveLength(6)
    expect(stubOpenAiTranscriptions()).toHaveLength(9)
  })

  it('leaves the server alone while another process has a piece with it, but not OpenAI', async () => {
    const first = await reader()
    const second = await reader()
    const paid = await openAiReader()
    await startTranscript(db(), first.userId, first.bookId, 'server')
    await startTranscript(db(), second.userId, second.bookId, 'server')
    const answered = gate()
    const asked = gate()
    server.transcribe = async () => {
      asked.open()
      await answered.opened
      return { body: WHISPER_ANSWER }
    }
    const working = workTranscripts(db())
    await asked.opened
    await startTranscript(db(), paid.userId, paid.bookId, 'openai')
    await workTranscripts(db())
    expect(server.seen).toHaveLength(1)
    expect(await job(paid.bookId)).toMatchObject({ state: 'done' })
    answered.open()
    await working
    expect(await job(second.bookId)).toMatchObject({ state: 'done' })
  })

  it('gives readers turns, a piece each', async () => {
    const first = await reader(2)
    const second = await reader(2)
    await startTranscript(db(), first.userId, first.bookId, 'server')
    await startTranscript(db(), second.userId, second.bookId, 'server')
    const left: number[][] = []
    server.transcribe = async () => {
      left.push([(await done(first.bookId)).filter(Boolean).length, (await done(second.bookId)).filter(Boolean).length])
      return { body: WHISPER_ANSWER }
    }
    await workTranscripts(db())
    expect(left).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
      [2, 1],
    ])
  })

  it('goes on where a process that died left off, once its lease is over', async () => {
    const { userId, bookId } = await reader(2)
    await startTranscript(db(), userId, bookId, 'server')
    await raw`
      update audio_transcripts set lease = gen_random_uuid(), leased_until = now() + interval '1 minute'
      where book_id = ${bookId}`
    await raw`update audio_transcript_pieces set done_at = now() where book_id = ${bookId} and seq = 0`
    await workTranscripts(db())
    expect(server.seen).toHaveLength(0)
    await raw`update audio_transcripts set leased_until = now() - interval '1 second' where book_id = ${bookId}`
    await workTranscripts(db())
    expect(server.seen).toHaveLength(1)
    expect(await job(bookId)).toMatchObject({ state: 'done' })
  })

  it('stores nothing from a process whose job was taken over', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    server.transcribe = async () => {
      await raw`
        update audio_transcripts set lease = gen_random_uuid(), leased_until = now() + interval '1 minute'
        where book_id = ${bookId}`
      return { body: WHISPER_ANSWER }
    }
    await workTranscripts(db())
    expect(await done(bookId)).toEqual([false])
    expect(await job(bookId)).toMatchObject({ state: 'waiting', held: true, attempts: 0 })
  })

  it('renews its lease while a slow piece is under way, and hangs up once the reader stops it', async () => {
    const { userId, bookId } = await reader(2)
    await startTranscript(db(), userId, bookId, 'server')
    const asked = gate()
    const hungUp = gate()
    server.transcribe = async (_request, signal) => {
      signal.addEventListener('abort', () => hungUp.open())
      asked.open()
      await hungUp.opened
      return { body: WHISPER_ANSWER }
    }
    const working = workTranscripts(db(), { leaseMs: 400, renewMs: 20 })
    await asked.opened
    await new Promise((resolve) => setTimeout(resolve, 600))
    const [held] = await raw`select leased_until > now() as live from audio_transcripts where book_id = ${bookId}`
    expect(held?.live).toBe(true)
    expect(await stopTranscript(db(), userId, bookId)).toBe('ok')
    await hungUp.opened
    await working
    expect(await job(bookId)).toEqual({ state: 'stopped', problem: null, attempts: 0, held: false, finished: false })
    expect(await done(bookId)).toEqual([false, false])
    expect((await events(userId)).at(-1)).toEqual([
      'book.transcript_ended',
      { bookId, source: 'server', model: 'base', pieces: 2, done: 0, outcome: 'stopped' },
    ])
  })

  it('sends nothing once the reader has stopped it, even when the next piece was being cut', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    const actual = await vi.importActual<typeof import('~/server/audiobooks/pieces')>('~/server/audiobooks/pieces')
    vi.mocked(openCutter).mockImplementationOnce(async (path, type) => {
      await stopTranscript(db(), userId, bookId)
      return actual.openCutter(path, type)
    })
    await workTranscripts(db())
    expect(server.seen).toEqual([])
    expect(await job(bookId)).toMatchObject({ state: 'stopped' })
  })

  it('keeps a few files open, so readers who take turns don’t have theirs read again for each piece', async () => {
    const first = await reader()
    const second = await reader()
    for (const { userId, bookId } of [first, second]) {
      await startTranscript(db(), userId, bookId, 'server')
      await raw`update audio_transcript_pieces set end_ms = 3000 where book_id = ${bookId}`
      await raw`
        insert into audio_transcript_pieces (book_id, seq, file_n, start_ms, end_ms)
        values (${bookId}, 1, 1, 3000, 6000), (${bookId}, 2, 1, 6000, 10057)`
    }
    await workTranscripts(db())
    expect(server.seen).toHaveLength(6)
    expect(openCutter).toHaveBeenCalledTimes(2)
  })

  it('hangs up when the audiobook is deleted', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    const asked = gate()
    server.transcribe = async (_request, signal) => {
      asked.open()
      await new Promise((resolve) => signal.addEventListener('abort', resolve))
      return { body: WHISPER_ANSWER }
    }
    const working = workTranscripts(db(), { renewMs: 20 })
    await asked.opened
    await deleteBook(db(), userId, bookId)
    await working
    expect(await job(bookId)).toBeUndefined()
  })

  it('gives its job back at once when the process is asked to stop, and takes no other', async () => {
    const { userId, bookId } = await reader(2)
    await startTranscript(db(), userId, bookId, 'server')
    const stopping = new AbortController()
    server.transcribe = async (_request, signal) => {
      stopping.abort()
      await new Promise((resolve) => signal.addEventListener('abort', resolve))
      return { body: WHISPER_ANSWER }
    }
    await workTranscripts(db(), { stopping: stopping.signal })
    expect(server.seen).toHaveLength(1)
    expect(await job(bookId)).toEqual({ state: 'waiting', problem: null, attempts: 0, held: false, finished: false })
  })

  it('tries again after 1, 5 and 30 minutes, 2 and 6 hours, and fails at the sixth failure in a row', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    server.transcribe = () => ({ status: 503, body: { error: 'loading' } })
    for (const [i, minutes] of [1, 5, 30, 120, 360].entries()) {
      await workTranscripts(db())
      expect(await job(bookId)).toMatchObject({ state: 'waiting', problem: 'busy', attempts: i + 1, held: false })
      expect(Math.abs((await waits(bookId)) - minutes * 60), `try ${i + 1}`).toBeLessThan(20)
      await dueNow(bookId)
    }
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'failed', problem: 'busy', held: false })
    expect(server.seen).toHaveLength(6)
    expect((await events(userId)).at(-1)?.[1]).toMatchObject({ outcome: 'failed', problem: 'busy', done: 0 })
  })

  it('starts the count of failures over once a piece is stored', async () => {
    const { userId, bookId } = await reader(2)
    await startTranscript(db(), userId, bookId, 'server')
    await raw`update audio_transcripts set attempts = 5, problem = 'busy' where book_id = ${bookId}`
    const answers = [{ body: WHISPER_ANSWER }, { status: 500, body: {} }]
    server.transcribe = () => answers.shift() as { body: unknown }
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'waiting', attempts: 1 })
    expect(await done(bookId)).toEqual([true, false])
  })

  it('fails at once on a rejected key, and goes on with a new one without sending what is done again', async () => {
    const { userId, bookId } = await openAiReader(5)
    await startTranscript(db(), userId, bookId, 'openai')
    /** The first four pieces go through, and the key is withdrawn before the fifth. */
    let answered = 0
    answerOpenAiTranscriptions(async () => {
      if (++answered === 4) await saveKey(db(), userId, 'openai', openAiKey(STUB_OPENAI_KEYS.rejected))
      return { body: { text: 'Once upon' } }
    })
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'failed', problem: 'key_rejected' })
    expect(await done(bookId)).toEqual([true, true, true, true, false])
    await saveKey(db(), userId, 'openai', openAiKey())
    answerOpenAiTranscriptions(() => ({ body: { text: 'The end' } }))
    expect(await resumeTranscript(db(), userId, bookId)).toBe('ok')
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'done', problem: null })
    expect(stubOpenAiTranscriptions()).toHaveLength(1)
    expect((await events(userId)).filter(([event]) => event === 'book.transcript_started').at(-1)?.[1]).toEqual({
      bookId,
      source: 'openai',
      model: 'gpt-transcribe',
      pieces: 1,
      resumed: true,
    })
  })

  it('keeps the pieces that went through when one sent with them failed', async () => {
    const { userId, bookId } = await openAiReader(3)
    await startTranscript(db(), userId, bookId, 'openai')
    let asked = 0
    answerOpenAiTranscriptions(() => (++asked === 2 ? { status: 500, body: {} } : { body: { text: 'Once' } }))
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'waiting', problem: 'busy', attempts: 1 })
    expect((await done(bookId)).filter(Boolean)).toHaveLength(2)
  })

  it('says when the key or the server it was started with is gone, or a file', async () => {
    const paid = await openAiReader()
    await startTranscript(db(), paid.userId, paid.bookId, 'openai')
    await deleteKey(db(), paid.userId, 'openai')
    await workTranscripts(db())
    expect(await job(paid.bookId)).toMatchObject({ state: 'failed', problem: 'no_key' })

    const gone = await reader()
    await startTranscript(db(), gone.userId, gone.bookId, 'server')
    await rm(join(root, String(gone.userId), gone.bookId, '1.mp3'))
    await workTranscripts(db())
    expect(await job(gone.bookId)).toMatchObject({ state: 'failed', problem: 'file_missing' })
  })

  it('says when a file can’t be read', async () => {
    const { userId, bookId } = await reader()
    await raw`update user_book_audio_files set media_type = 'audio/mp4' where book_id = ${bookId}`
    const folder = join(root, String(userId), bookId)
    await copyFile(new URL('../../../fixtures/audio/truncated.m4b', import.meta.url), join(folder, '1.m4b'))
    await startTranscript(db(), userId, bookId, 'server')
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'failed', problem: 'bad_audio' })
    expect(server.seen).toEqual([])
  })

  it('leaves a disabled account’s job waiting, and every job while there is no audiobooks folder', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    await setDisabled(db(), userId, true)
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'waiting', problem: null })
    await setDisabled(db(), userId, false)
    config.audiobooksDir = null
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'waiting', problem: null })
    expect(server.seen).toEqual([])
  })
})

describe('wakeTranscripts', () => {
  it('works in the background, and looks again for a job that comes as it ends', async () => {
    const first = await reader()
    const second = await reader()
    await startTranscript(db(), first.userId, first.bookId, 'server')
    server.transcribe = async () => {
      if (server.seen.length === 1) {
        await startTranscript(db(), second.userId, second.bookId, 'server')
        wakeTranscripts(db())
      }
      return { body: WHISPER_ANSWER }
    }
    expect(wakeTranscripts(db())).toBeUndefined()
    await vi.waitFor(async () => expect(await job(second.bookId)).toMatchObject({ state: 'done' }), 5000)
    expect(await job(first.bookId)).toMatchObject({ state: 'done' })
  })

  it('logs what goes wrong, rather than failing the request that woke it', async () => {
    const broken = Object.assign(() => Promise.reject(new Error('no database')), {
      begin: () => Promise.reject(new Error('no database')),
    }) as unknown as ReturnType<typeof getDb>
    wakeTranscripts(broken)
    await vi.waitFor(() => expect(vi.mocked(console.error).mock.calls.join()).toContain('no database'))
  })
})

describe('stopping, resuming and deleting', () => {
  it('only stops what is under way, and only resumes what was stopped or failed', async () => {
    const { userId, bookId } = await reader()
    const { id: otherId } = await newReader(db())
    expect(await stopTranscript(db(), userId, bookId)).toBe('changed')
    expect(await resumeTranscript(db(), userId, bookId)).toBe('changed')
    await startTranscript(db(), userId, bookId, 'server')
    expect(await resumeTranscript(db(), userId, bookId)).toBe('changed')
    for (const change of [stopTranscript, resumeTranscript, deleteTranscript])
      expect(await change(db(), otherId, bookId)).toBe('missing')
    expect(await stopTranscript(db(), userId, bookId)).toBe('ok')
    expect(await stopTranscript(db(), userId, bookId)).toBe('changed')
    await workTranscripts(db())
    expect(server.seen).toEqual([])
    config.transcription = null
    expect(await resumeTranscript(db(), userId, bookId)).toBe('no_source')
    config.transcription = { baseUrl: server.base, model: 'better' }
    expect(await resumeTranscript(db(), userId, bookId)).toBe('ok')
    await workTranscripts(db())
    expect(await job(bookId)).toMatchObject({ state: 'done' })
    expect((await raw`select model from audio_transcripts`)[0]?.model).toBe('better')
    expect(await resumeTranscript(db(), userId, bookId)).toBe('changed')
  })

  it('counts a resume toward the day’s limit', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    await stopTranscript(db(), userId, bookId)
    for (let i = 1; i < TRANSCRIPT_LIMIT.max; i++) await recordEvent(raw, 'book.transcript_started', { userId })
    expect(await resumeTranscript(db(), userId, bookId)).toBe('limit')
  })

  it('deletes the transcript and the marks made from it, and no others', async () => {
    const { userId, bookId } = await reader()
    await startTranscript(db(), userId, bookId, 'server')
    await raw`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text, aligned)
      values (${bookId}, 0, 1, 0, 1000, 'Words.', true)`
    expect(await deleteTranscript(db(), userId, bookId)).toBe('ok')
    expect(await raw`select 1 from audio_transcript_pieces`).toHaveLength(0)
    expect(await raw`select 1 from user_book_overlay_clips`).toHaveLength(0)
    expect(await deleteTranscript(db(), userId, bookId)).toBe('changed')
  })

  it('lets one of two starts at once through', async () => {
    const { userId, bookId } = await reader()
    const both = await Promise.all([
      startTranscript(db(), userId, bookId, 'server'),
      startTranscript(db(), userId, bookId, 'server'),
    ])
    expect(both.sort()).toEqual(['exists', 'ok'])
  })
})

describe('the audiobook page’s forms, without JavaScript', () => {
  async function posting() {
    const made = await reader(2)
    const cookie = await sessionCookie(db(), made.userId)
    const post = async (fields: Record<string, string>, as = cookie) => {
      const response = await handleBookForm(
        new Request(`${config.appOrigin}/account/books/${made.bookId}`, {
          method: 'POST',
          headers: { cookie: as, origin: config.appOrigin },
          body: new URLSearchParams(fields),
        }),
        made.bookId,
      )
      expect(response.status).toBe(303)
      return response.headers.get('location')?.split('?')[1]
    }
    const view = async () => {
      const book = await loadPrivateBookPage(db(), made.userId, made.bookId)
      return book?.format === 'audio' ? book.page.transcript : undefined
    }
    return { ...made, post, view }
  }

  it('start, stop, continue and delete a transcript, and the page shows each', async () => {
    const { post, view } = await posting()
    expect(await view()).toEqual({ state: 'none', sources: ['server'] })
    const stopped = gate()
    const asked = gate()
    server.transcribe = async () => {
      asked.open()
      await stopped.opened
      return { body: WHISPER_ANSWER }
    }
    expect(await post({ intent: 'transcribe', source: 'server' })).toBe('status=transcribing')
    /** The form starts the work itself, rather than leave it to the next minute's task. */
    await asked.opened
    const begun = { source: 'server', done: 0, pieces: 2, problem: null, marks: null }
    expect(await view()).toEqual({ state: 'waiting', ...begun })
    expect(await post({ intent: 'transcribe', source: 'server' })).toBe('error=transcript-exists')
    expect(await post({ intent: 'transcript-stop' })).toBe('status=transcript-stopped')
    expect(await view()).toEqual({ state: 'stopped', ...begun })
    expect(await post({ intent: 'transcript-stop' })).toBe('error=transcript-changed')
    stopped.open()
    server.transcribe = () => ({ body: WHISPER_ANSWER })
    expect(await post({ intent: 'transcript-resume' })).toBe('status=transcribing')
    await vi.waitFor(async () => expect(await view()).toMatchObject({ state: 'done', done: 2 }), 5000)
    expect(await post({ intent: 'transcript-delete' })).toBe('status=transcript-deleted')
    expect(await post({ intent: 'transcript-delete' })).toBe('error=transcript-changed')
    expect(await view()).toEqual({ state: 'none', sources: ['server'] })
  })

  it('refuse a source that isn’t one or isn’t set up, and another reader’s audiobook', async () => {
    const { userId, post, view } = await posting()
    for (const source of ['', 'endpoint', 'openai'])
      expect(await post({ intent: 'transcribe', source })).toBe('error=transcript-no-source')
    const stranger = await newReader(db())
    const theirs = await sessionCookie(db(), stranger.id)
    expect(await post({ intent: 'transcribe', source: 'server' }, theirs)).toBe('error=missing')
    config.transcription = null
    expect(await view()).toEqual({ state: 'none', sources: [] })
    await saveKey(db(), userId, 'openai', openAiKey())
    expect(await view()).toEqual({ state: 'none', sources: ['openai'] })
    expect(server.seen).toEqual([])
    expect(stubOpenAiTranscriptions()).toEqual([])
  })

  it('name each other refusal, and start nothing', async () => {
    const { userId, bookId } = await reader()
    const form = new FormData()
    form.set('source', 'server')
    const start = () => postTranscript(db(), { userId, ip: null }, bookId, 'transcribe', form)
    await raw`update user_book_audio_files set duration_ms = 172800000 where book_id = ${bookId}`
    await raw`
      insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
      values (${bookId}, 2, 'audio/mpeg', 1000, 1000, 172800000)`
    expect(await start()).toBe('error=transcript-too-long')
    await raw`delete from user_book_audio_files where book_id = ${bookId} and n = 2`
    for (let i = 0; i < TRANSCRIPT_LIMIT.max; i++) await recordEvent(raw, 'book.transcript_started', { userId })
    expect(await start()).toBe('error=transcript-limit')
    expect(await job(bookId)).toBeUndefined()
  })

  it('show no transcript for an audiobook with a narrated EPUB’s timings', async () => {
    const { bookId, post, view } = await posting()
    await raw`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text)
      values (${bookId}, 0, 1, 0, 1000, 'Words.')`
    expect(await view()).toBeNull()
    expect(await post({ intent: 'transcribe', source: 'server' })).toBe('error=transcript-narrated')
  })
})
