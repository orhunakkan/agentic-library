import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { privateBookSlug } from '~/shared/content/book-slug'
import { it, raw } from '../../../support/server/db-test'
import { newReader, sessionCookie } from '../../../support/server/users'

vi.mock('~/server/repository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/repository')>()
  return { ...actual, loadBook: vi.fn(actual.loadBook) }
})

import { saveKey } from '~/server/api-keys'
import { openBook } from '~/server/books/book'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { SPEECH_LIMIT } from '~/server/rate-limit'
import { loadBook } from '~/server/repository'
import { handleSpeak, keyVoicesState, speechVoicesState } from '~/server/speech/actions'
import { addReplacement } from '~/server/speech/replacements'
import { charactersSince, KEEP_DAYS, recordUsage, usageLast30Days, usageSince } from '~/server/speech/store'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { setSpeechModel } from '~/server/users'
import { NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { OPENAI_SPEECH_MODEL, OPENAI_VOICES } from '~/shared/read-aloud/openai-voices'
import { chapterIntro, utterances } from '~/shared/read-aloud/sentences'
import type { SpeechChapter } from '~/shared/read-aloud/speech-text'
import { anthropicKey } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, STUB_ENDPOINT_KEY, startCompatibleStub } from '../../../stubs/compatible-stub'
import {
  elevenLabsKey,
  elevenLabsStub,
  resetElevenLabsStub,
  STUB_ELEVENLABS_KEYS,
  stubSpeechRequests,
} from '../../../stubs/elevenlabs-stub'
import {
  openAiKey,
  openAiStub,
  resetOpenAiSpeech,
  STUB_OPENAI_KEYS,
  STUB_SPEECH_MP3,
  stubOpenAiSpeech,
} from '../../../stubs/openai-stub'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})
beforeEach(async () => {
  resetElevenLabsStub()
  resetOpenAiSpeech()
})

const origin = getConfig().appOrigin
const BOOK = 'pride-and-prejudice'
const VOICE = 'StubVoiceAria01'

const calls: string[] = []
const stubFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  calls.push(url)
  if (url.startsWith(getConfig().openAiApiBase)) return openAiStub(new Request(url, init))
  return elevenLabsStub(new Request(url.replace('https://api.elevenlabs.io', 'http://stub/test-elevenlabs'), init))
}) as typeof fetch
beforeEach(() => {
  calls.length = 0
})

/** A plain member: no grant and no subscription, so every case shows ElevenLabs voices work for any account with a key. */
async function reader({ key = elevenLabsKey() as string | null } = {}) {
  const user = await newReader(db())
  if (key) await saveKey(db(), user.id, 'elevenlabs', key)
  return { user, cookie: await sessionCookie(db(), user.id) }
}

const CARNET = ['<p>The first page ends here.</p>', '<p>The second page begins. It goes on.</p>']

async function privateBook(userId: number, ready = true, pages = CARNET) {
  const start = await startImport(
    db(),
    userId,
    {
      title: 'Carnet',
      author: 'Ada',
      language: 'en-GB',
      details: NO_DETAILS,
      chapterCount: 1,
    },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  if (ready) {
    await storeChapter(db(), userId, start.id, 0, { title: 'One', pages }, DEFAULT_LIMITS)
    expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  }
  return privateBookSlug(start.id)
}

let chapter1: SpeechChapter
beforeAll(async () => {
  const book = await openBook(null, null, BOOK)
  const found = book?.format === 'text' ? await book.speechChapter(0) : null
  if (!found) throw new Error(`${BOOK} has no first chapter`)
  chapter1 = found.chapter
})

const said = (chapter: SpeechChapter, page: number) => utterances(chapter.pages[page] ?? { text: '', blocks: [] }, 'en')

function spanOf(n: number, page = 0, extra: Record<string, unknown> = {}) {
  const u = said(chapter1, page)[n]
  if (!u) throw new Error('no such utterance')
  return {
    book: BOOK,
    chapter: 0,
    voice: VOICE,
    position: chapter1.pages[page]?.position,
    start: u.start,
    end: u.end,
    ...extra,
  }
}

function post(cookie: string | null, payload: unknown, headers: Record<string, string> = {}) {
  return new Request(`${origin}/account/read-aloud/speak`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  })
}

const speak = (cookie: string | null, payload: unknown, headers: Record<string, string> = {}) =>
  handleSpeak(post(cookie, payload, headers), { fetch: stubFetch })

const allUsage = (userId: number) =>
  raw<{ characters: number; other_characters: number; requests: number }[]>`
    select characters, other_characters, requests from speech_usage where user_id = ${userId}`

const usageRows = (userId: number) =>
  raw<{ characters: number; requests: number }[]>`
    select characters, requests from speech_usage where user_id = ${userId}`

const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

describe('the usage store', () => {
  it('adds each generation to its minute, scoped to the user, and sums the last hour', async () => {
    const a = await reader()
    const b = await reader()
    const now = new Date('2026-11-07T12:00:30Z')
    await recordUsage(db(), a.user.id, 100, now)
    await recordUsage(db(), a.user.id, 50, new Date('2026-11-07T12:00:59Z'))
    await recordUsage(db(), a.user.id, 70, new Date('2026-11-07T11:30:00Z'))
    await recordUsage(db(), a.user.id, 999, new Date('2026-11-07T10:30:00Z'))
    await recordUsage(db(), b.user.id, 5, now)
    expect(
      await raw`select minute, characters, requests from speech_usage where user_id = ${a.user.id} order by minute`,
    ).toEqual([
      { minute: new Date('2026-11-07T10:30:00Z'), characters: 999, requests: 1 },
      { minute: new Date('2026-11-07T11:30:00Z'), characters: 70, requests: 1 },
      { minute: new Date('2026-11-07T12:00:00Z'), characters: 150, requests: 2 },
    ])
    const hourAgo = new Date(now.getTime() - 60 * 60_000)
    expect(await charactersSince(db(), a.user.id, hourAgo)).toBe(220)
    expect((await usageSince(db(), a.user.id, hourAgo)).map((m) => m.characters)).toEqual([70, 150])
    expect(await charactersSince(db(), b.user.id, hourAgo)).toBe(5)
    expect(await charactersSince(db(), 999_999, hourAgo)).toBe(0)
  })

  it('sweeps the user’s rows past 31 days when it records one, and counts 30 days for the page', async () => {
    const a = await reader()
    const b = await reader()
    const now = new Date()
    const days = (n: number) => new Date(now.getTime() - n * 24 * 60 * 60_000)
    await raw`
      insert into speech_usage (user_id, minute, characters, requests) values
        (${a.user.id}, date_trunc('minute', ${days(KEEP_DAYS + 1)}::timestamptz), 1000, 1),
        (${a.user.id}, date_trunc('minute', ${days(30.5)}::timestamptz), 300, 1),
        (${a.user.id}, date_trunc('minute', ${days(2)}::timestamptz), 20, 1),
        (${b.user.id}, date_trunc('minute', ${days(KEEP_DAYS + 1)}::timestamptz), 7, 1)`
    await recordUsage(db(), a.user.id, 1, now)
    expect((await usageRows(a.user.id)).map((r) => r.characters).sort((x, y) => x - y)).toEqual([1, 20, 300])
    expect((await usageRows(b.user.id)).map((r) => r.characters)).toEqual([7])
    expect(await usageLast30Days(db(), a.user.id, now)).toBe(21)
  })

  it('goes when the user does', async () => {
    const a = await reader()
    await recordUsage(db(), a.user.id, 10)
    await raw`delete from users where id = ${a.user.id}`
    expect((await raw`select 1 from speech_usage`).count).toBe(0)
  })
})

describe('POST /account/read-aloud/speak', () => {
  it('refuses a signed-out reader', async () => {
    await reader()
    const signedOut = await speak(null, spanOf(0))
    expect([signedOut.status, await signedOut.json()]).toEqual([401, { error: 'signed_out' }])
    expect(signedOut.headers.get('cache-control')).toBe('private, no-store')
  })

  it('refuses a bad body', async () => {
    const { cookie } = await reader()
    expect((await speak(cookie, '{not json')).status).toBe(400)
    expect((await speak(cookie, { ...spanOf(0), text: 'Say this.' })).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('refuses a span that isn’t one of the page’s utterances, and a page the chapter hasn’t', async () => {
    const { user, cookie } = await reader()
    const first = spanOf(0)
    for (const body of [
      { ...first, end: first.end - 1 },
      { ...first, start: first.start + 1 },
      { ...first, end: spanOf(1).end },
      { ...first, position: { chapter: 'chapter-1', page: 99 } },
      { ...first, position: { chapter: 'chapter-2', page: 1 } },
      { ...first, position: { printedPage: 1 } },
    ]) {
      const response = await speak(cookie, body)
      expect([response.status, await response.json()], JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    }
    expect(calls).toEqual([])
    expect(await usageRows(user.id)).toEqual([])
  })

  it('is a 404 for an unknown book or chapter, another reader’s private book and an unfinished one', async () => {
    const { user, cookie } = await reader()
    const other = await reader()
    const theirs = await privateBook(other.user.id)
    const unfinished = await privateBook(user.id, false)
    for (const body of [
      { ...spanOf(0), book: 'no-such-book' },
      { ...spanOf(0), chapter: 9999 },
      { book: theirs, chapter: 0, voice: VOICE, intro: true },
      { book: unfinished, chapter: 0, voice: VOICE, intro: true },
      { book: theirs, chapter: 5000, voice: VOICE, intro: true },
    ]) {
      const response = await speak(cookie, body)
      expect([response.status, await response.json()], JSON.stringify(body)).toEqual([404, { error: 'not_found' }])
    }
  })

  it('is a 409 without an ElevenLabs key, even with an Anthropic one', async () => {
    const { user, cookie } = await reader({ key: null })
    await saveKey(db(), user.id, 'anthropic', anthropicKey())
    const response = await speak(cookie, spanOf(0))
    expect([response.status, await response.json()]).toEqual([409, { error: 'no_key' }])
    expect(calls).toEqual([])
  })

  it('is a 429 with retryAt once the hour’s 240,000 characters are used', async () => {
    const { user, cookie } = await reader()
    await raw`
      insert into speech_usage (user_id, minute, characters, requests)
      values (${user.id}, date_trunc('minute', now()), ${SPEECH_LIMIT.max}, 900)`
    const response = await speak(cookie, spanOf(0))
    expect(response.status).toBe(429)
    const body = await response.json()
    expect(body.error).toBe('rate')
    expect(new Date(body.retryAt).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000)
    expect(calls).toEqual([])
  })

  it('speaks the page’s own text with its neighbours, answers the audio and words, and counts the characters', async () => {
    const { user, cookie } = await reader()
    await setSpeechModel(db(), user.id, 'eleven_v4')
    const u = said(chapter1, 0)[1]
    const response = await speak(cookie, spanOf(1))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const answer = await response.json()
    expect(Object.keys(answer)).toEqual(['audio', 'words', 'format'])
    expect(answer.format).toBe('low')
    expect(Buffer.from(answer.audio, 'base64').subarray(0, 2)).toEqual(Buffer.from([0xff, 0xfb]))
    const text = chapter1.pages[0]?.text ?? ''
    const words = answer.words as { start: number; end: number; t0: number; t1: number }[]
    expect(words.map((w) => text.slice(w.start, w.end)).join(' ')).toBe(u?.say)
    expect(words[0]?.t0).toBe(0)
    expect(words.at(-1)?.t1).toBe(1000)

    const [sent] = stubSpeechRequests()
    expect(sent).toMatchObject({ voice: VOICE, format: 'mp3_44100_64' })
    expect(sent?.body).toMatchObject({ text: u?.say, model_id: 'eleven_v4', language_code: 'en' })
    expect(sent?.body.previous_text).toBe(said(chapter1, 0)[0]?.say)
    expect(String(sent?.body.next_text).startsWith(said(chapter1, 0)[2]?.say ?? 'none')).toBe(true)
    expect(await usageRows(user.id)).toEqual([{ characters: u?.say.length, requests: 1 }])
    const [key] = await raw<
      { last_used_at: Date | null }[]
    >`select last_used_at from api_keys where user_id = ${user.id}`
    expect(key?.last_used_at).toBeInstanceOf(Date)
  })

  it('says the chapter’s intro, with no words, and the chapter’s first sentences after it', async () => {
    const { user, cookie } = await reader()
    const response = await speak(cookie, { book: BOOK, chapter: 0, voice: VOICE, intro: true })
    expect(response.status).toBe(200)
    expect((await response.json()).words).toEqual([])
    const [sent] = stubSpeechRequests()
    expect(sent?.body.text).toBe(chapterIntro(chapter1))
    expect(sent?.body.previous_text).toBeUndefined()
    expect(String(sent?.body.next_text).startsWith(said(chapter1, 0)[0]?.say ?? 'none')).toBe(true)
    expect(await usageRows(user.id)).toEqual([{ characters: chapterIntro(chapter1).length, requests: 1 }])
  })

  it('takes previous_text across a page break, in the reader’s own private book', async () => {
    const { user, cookie } = await reader()
    const book = await privateBook(user.id)
    const response = await speak(cookie, {
      book,
      chapter: 0,
      voice: VOICE,
      position: { chapter: 'one', page: 2 },
      start: 0,
      end: 'The second page begins.'.length,
    })
    expect(response.status).toBe(200)
    const [sent] = stubSpeechRequests()
    expect(sent?.body).toMatchObject({
      text: 'The second page begins.',
      previous_text: 'The first page ends here.',
      next_text: 'It goes on.',
      language_code: 'en',
    })
  })

  it('is sent a sentence without its citation numbers, and still maps the words back to the page', async () => {
    const { user, cookie } = await reader()
    const text = 'Cats[1] purr at night [2–4]. Dogs bark.'
    const book = await privateBook(user.id, true, [`<p>${text}</p>`])
    const end = 'Cats[1] purr at night [2–4].'.length
    const response = await speak(cookie, {
      book,
      chapter: 0,
      voice: VOICE,
      position: { chapter: 'one', page: 1 },
      start: 0,
      end,
    })
    expect(response.status).toBe(200)
    const { words } = (await response.json()) as { words: { start: number; end: number }[] }
    expect(stubSpeechRequests()[0]?.body.text).toBe('Cats purr at night.')
    expect(words.slice(0, 3).map((word) => text.slice(word.start, word.end))).toEqual(['Cats', 'purr', 'at'])
    expect(words).toHaveLength(4)
    expect(words[3]).toMatchObject({ start: text.indexOf('night'), end })
  })

  it('says the reader’s replacements, counts them, and maps the words back to the page', async () => {
    const { user, cookie } = await reader()
    const other = await reader()
    await addReplacement(db(), user.id, { phrase: 'Nguyen', say: 'win' })
    await addReplacement(db(), other.user.id, { phrase: 'purred', say: 'never said' })
    const text = 'Nguyen’s cat[1] purred. Nguyen smiled.'
    const book = await privateBook(user.id, true, [`<p>${text}</p>`])
    const end = text.indexOf(' Nguyen smiled')
    const sentence = { book, chapter: 0, voice: VOICE, position: { chapter: 'one', page: 1 }, start: 0, end }
    const response = await speak(cookie, sentence)
    expect(response.status).toBe(200)
    const { words } = (await response.json()) as { words: { start: number; end: number }[] }
    expect(stubSpeechRequests()[0]?.body).toMatchObject({ text: 'win’s cat purred.', next_text: 'win smiled.' })
    expect(words.map((word) => text.slice(word.start, word.end))).toEqual(['Nguyen’s', 'cat', 'purred.'])
    expect(await usageRows(user.id)).toEqual([{ characters: 'win’s cat purred.'.length, requests: 1 }])
  })

  it('says the reader’s replacements in a chapter’s intro', async () => {
    const { user, cookie } = await reader()
    await addReplacement(db(), user.id, { phrase: 'one', say: 'the first' })
    const book = await privateBook(user.id)
    expect((await speak(cookie, { book, chapter: 0, voice: VOICE, intro: true })).status).toBe(200)
    expect(stubSpeechRequests()[0]?.body.text).toBe('Chapter 1. the first.')
  })

  it('answers each ElevenLabs failure with its code, logs only the status, and still counts the characters', async () => {
    const cases = [
      [STUB_ELEVENLABS_KEYS.rejected, 502, 'key_rejected'],
      [STUB_ELEVENLABS_KEYS.noCredits, 502, 'no_credits'],
      [STUB_ELEVENLABS_KEYS.busy, 503, 'busy'],
      [STUB_ELEVENLABS_KEYS.voiceGone, 404, 'voice_gone'],
    ] as const
    const errors = quiet()
    for (const [ending, status, error] of cases) {
      const { user, cookie } = await reader({ key: elevenLabsKey(ending) })
      const response = await speak(cookie, spanOf(0))
      expect([response.status, await response.json()], ending).toEqual([status, { error }])
      expect(await usageRows(user.id)).toEqual([{ characters: said(chapter1, 0)[0]?.say.length, requests: 1 }])
    }
    const failing = (async () => new Response('<html>down</html>', { status: 500 })) as typeof fetch
    const { cookie } = await reader()
    const down = await handleSpeak(post(cookie, spanOf(0)), { fetch: failing })
    expect([down.status, await down.json()]).toEqual([502, { error: 'failed' }])
    const logged = errors.mock.calls.join('\n')
    expect(logged).toContain('ElevenLabs answered 402 (no_credits)')
    expect(logged).not.toContain(said(chapter1, 0)[0]?.say ?? 'none')
    expect(logged).not.toContain('el-test-valid')
  })

  it('tries 128 kbps once when 64 kbps is refused, says so, and counts the characters once', async () => {
    const { user, cookie } = await reader({ key: elevenLabsKey(STUB_ELEVENLABS_KEYS.free) })
    const response = await speak(cookie, spanOf(0))
    expect(response.status).toBe(200)
    expect((await response.json()).format).toBe('standard')
    expect(stubSpeechRequests().map((r) => r.format)).toEqual(['mp3_44100_64', 'mp3_44100_128'])
    expect(await usageRows(user.id)).toEqual([{ characters: said(chapter1, 0)[0]?.say.length, requests: 1 }])

    resetElevenLabsStub()
    const standard = await speak(cookie, spanOf(1, 0, { format: 'standard' }))
    expect((await standard.json()).format).toBe('standard')
    expect(stubSpeechRequests().map((r) => r.format)).toEqual(['mp3_44100_128'])
  })

  it('answers permission when both rates are refused, counting the characters once', async () => {
    quiet()
    const { user, cookie } = await reader({ key: elevenLabsKey(STUB_ELEVENLABS_KEYS.noPermission) })
    const response = await speak(cookie, spanOf(0))
    expect([response.status, await response.json()]).toEqual([502, { error: 'permission' }])
    expect(stubSpeechRequests().map((r) => r.format)).toEqual(['mp3_44100_64', 'mp3_44100_128'])
    expect(await usageRows(user.id)).toEqual([{ characters: said(chapter1, 0)[0]?.say.length, requests: 1 }])
  })

  it('answers failed when a chapter can’t be read, as when a content file is broken', async () => {
    const errors = quiet()
    const { cookie } = await reader()
    vi.mocked(loadBook).mockRejectedValueOnce(new Error('unreadable content file'))
    const response = await speak(cookie, spanOf(0))
    expect([response.status, await response.json()]).toEqual([500, { error: 'failed' }])
    expect(errors.mock.calls.join(' ')).toContain('unreadable content file')
    expect(calls).toEqual([])
  })

  it('answers failed when the database does', async () => {
    const errors = quiet()
    const { cookie } = await reader()
    await raw`alter table speech_usage rename to speech_usage_gone`
    try {
      const response = await speak(cookie, spanOf(0))
      expect([response.status, await response.json()]).toEqual([500, { error: 'failed' }])
    } finally {
      await raw`alter table speech_usage_gone rename to speech_usage`
    }
    expect(errors).toHaveBeenCalled()
  })
})

describe('speechVoicesState', () => {
  const request = (cookie: string | null) =>
    new Request(`${origin}/_serverFn/getSpeechVoices`, { headers: cookie ? { cookie } : {} })
  const voices = (cookie: string | null, book = BOOK) => speechVoicesState(request(cookie), book, { fetch: stubFetch })

  it('lists the reader’s voices, the book’s language first, with only what the menu shows, and their model', async () => {
    const { user, cookie } = await reader()
    await setSpeechModel(db(), user.id, 'eleven_v4')
    expect(await voices(cookie)).toEqual({
      state: 'ready',
      model: 'eleven_v4',
      voices: [
        { id: 'StubVoiceAria01', name: 'Aria', accent: 'british', gender: 'female', languages: ['en'] },
        { id: 'StubVoiceBen02', name: 'Ben', accent: 'american', gender: 'male', languages: ['en'] },
        { id: 'StubVoiceCamille03', name: 'Camille', accent: 'parisian', gender: 'female', languages: ['fr'] },
      ],
    })
    expect(calls).toEqual(['https://api.elevenlabs.io/v2/voices?page_size=100'])
  })

  it('puts French voices first for the reader’s own French book', async () => {
    const { user, cookie } = await reader()
    const start = await startImport(
      db(),
      user.id,
      {
        title: 'Carnet',
        author: 'Ada',
        language: 'fr',
        details: NO_DETAILS,
        chapterCount: 1,
      },
      new Date(),
      DEFAULT_LIMITS,
    )
    if (!start.ok) throw new Error('could not start')
    await storeChapter(db(), user.id, start.id, 0, { title: 'Un', pages: ['<p>Paris.</p>'] }, DEFAULT_LIMITS)
    await finishImport(db(), user.id, start.id, null)
    const state = await voices(cookie, privateBookSlug(start.id))
    expect(state.state === 'ready' && state.voices.map((v) => v.name)).toEqual(['Camille', 'Aria', 'Ben'])
  })

  it('says signed out, not found, no key, rejected, permission and unavailable', async () => {
    expect(await voices(null)).toEqual({ state: 'signed_out' })
    const { user, cookie } = await reader({ key: null })
    expect(await voices(cookie, 'no-such-book')).toEqual({ state: 'not_found' })
    expect(await voices(cookie, 'Not a slug')).toEqual({ state: 'not_found' })
    const other = await reader()
    expect(await voices(cookie, await privateBook(other.user.id))).toEqual({ state: 'not_found' })
    expect(await voices(cookie, await privateBook(user.id, false))).toEqual({ state: 'not_found' })
    expect(await voices(cookie)).toEqual({ state: 'no_key' })
    const errors = quiet()
    for (const [ending, state] of [
      [STUB_ELEVENLABS_KEYS.rejected, 'key_rejected'],
      [STUB_ELEVENLABS_KEYS.noVoices, 'permission'],
      [STUB_ELEVENLABS_KEYS.down, 'unavailable'],
    ] as const) {
      const r = await reader({ key: elevenLabsKey(ending) })
      expect(await voices(r.cookie), ending).toEqual({ state })
    }
    expect(errors.mock.calls.join(' ')).toContain('ElevenLabs answered 500')
    const unreachable = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    const r = await reader()
    expect(await speechVoicesState(request(r.cookie), BOOK, { fetch: unreachable })).toEqual({ state: 'unavailable' })
    expect(errors.mock.calls.join(' ')).toContain('ElevenLabs answered none')
    await raw`alter table api_keys rename to api_keys_gone`
    try {
      expect(await voices(cookie)).toEqual({ state: 'unavailable' })
    } finally {
      await raw`alter table api_keys_gone rename to api_keys`
    }
  })
})

const config = getConfig()

describe('read aloud on OpenAI and the reader’s own endpoint', () => {
  let endpoint: CompatibleStub
  beforeAll(async () => {
    endpoint = await startCompatibleStub()
  })
  afterAll(async () => {
    await endpoint.close()
  })
  beforeEach(() => {
    config.aiEndpointPrivate = true
    endpoint.seen.length = 0
  })
  afterEach(() => {
    config.aiEndpointPrivate = false
  })

  async function withEndpoint(
    userId: number,
    speech: { model: string | null; voices: string[] },
    base = endpoint.base,
  ) {
    await raw`
      insert into ai_endpoints (user_id, base_url, model, speech_model, speech_voices)
      values (${userId}, ${base}, 'stub-llama', ${speech.model}, ${speech.voices}::text[])`
  }

  const openAi = (n: number, extra: Record<string, unknown> = {}) =>
    spanOf(n, 0, { provider: 'openai', voice: 'marin', ...extra })
  const own = (n: number, extra: Record<string, unknown> = {}) =>
    spanOf(n, 0, { provider: 'compatible', voice: 'af_heart', ...extra })

  it('speaks the server’s own sentence in an OpenAI voice, with no neighbours and no words, and counts it apart', async () => {
    const { user, cookie } = await reader({ key: null })
    await saveKey(db(), user.id, 'openai', openAiKey())
    const u = said(chapter1, 0)[1]
    const response = await speak(cookie, openAi(1))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.json()).toEqual({
      audio: STUB_SPEECH_MP3.toString('base64'),
      words: [],
      format: 'standard',
    })
    expect(stubOpenAiSpeech()).toEqual([
      { model: OPENAI_SPEECH_MODEL, voice: 'marin', input: u?.say, response_format: 'mp3' },
    ])
    expect(calls).toEqual([`${getConfig().openAiApiBase}/v1/audio/speech`])
    expect(await allUsage(user.id)).toEqual([{ characters: 0, other_characters: u?.say.length, requests: 1 }])
  })

  it('refuses a voice OpenAI hasn’t with a 400, and an OpenAI voice without an OpenAI key with a 409', async () => {
    const { user, cookie } = await reader()
    const unknown = await speak(cookie, openAi(0, { voice: VOICE }))
    expect([unknown.status, await unknown.json()]).toEqual([400, { error: 'invalid' }])
    const noKey = await speak(cookie, openAi(0))
    expect([noKey.status, await noKey.json()]).toEqual([409, { error: 'no_key' }])
    expect(calls).toEqual([])
    expect(await allUsage(user.id)).toEqual([])
  })

  it('answers each OpenAI failure with its code and logs only the status', async () => {
    const errors = quiet()
    const cases = [
      [openAiKey(STUB_OPENAI_KEYS.rejected), 'marin', 502, 'key_rejected'],
      [openAiKey(STUB_OPENAI_KEYS.billing), 'marin', 502, 'no_credits'],
      [openAiKey(STUB_OPENAI_KEYS.rateLimited), 'marin', 503, 'busy'],
      [openAiKey(STUB_OPENAI_KEYS.down), 'marin', 503, 'busy'],
      [openAiKey(), 'shimmer', 404, 'voice_gone'],
    ] as const
    for (const [key, voice, status, error] of cases) {
      const { user, cookie } = await reader({ key: null })
      await saveKey(db(), user.id, 'openai', key)
      resetOpenAiSpeech()
      const response = await speak(cookie, openAi(0, { voice }))
      expect([response.status, await response.json()], `${key} ${voice}`).toEqual([status, { error }])
      /** Asked once: the SDK's own retries would outlast the player's 30-second start watchdog. */
      expect(stubOpenAiSpeech(), `${key} ${voice}`).toHaveLength(1)
    }
    const logged = errors.mock.calls.join('\n')
    expect(logged).toContain('OpenAI answered 429 (no_credits)')
    expect(logged).not.toContain(said(chapter1, 0)[0]?.say ?? 'none')
    expect(logged).not.toContain('Invalid value for voice')
    expect(logged).not.toContain('sk-test-openai')
  })

  it('is a 409 without an endpoint, or with one that has no speech model', async () => {
    const { user, cookie } = await reader()
    const none = await speak(cookie, own(0))
    expect([none.status, await none.json()]).toEqual([409, { error: 'no_key' }])
    await withEndpoint(user.id, { model: null, voices: [] })
    const noModel = await speak(cookie, own(0))
    expect([noModel.status, await noModel.json()]).toEqual([409, { error: 'no_key' }])
    expect(endpoint.seen).toEqual([])
  })

  it('refuses a voice the endpoint wasn’t saved with', async () => {
    const { user, cookie } = await reader()
    await withEndpoint(user.id, { model: 'kokoro', voices: ['af_heart'] })
    const response = await speak(cookie, own(0, { voice: 'am_michael' }))
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid' }])
    expect(endpoint.seen).toEqual([])
  })

  it('speaks the server’s own sentence in the endpoint’s voice, with its key when it has one', async () => {
    const { user, cookie } = await reader({ key: null })
    await withEndpoint(user.id, { model: 'kokoro', voices: ['af_heart', 'af_heart(2)+am_michael(1)'] })
    const u = said(chapter1, 0)[2]
    const response = await speak(cookie, own(2, { voice: 'af_heart(2)+am_michael(1)' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ audio: STUB_SPEECH_MP3.toString('base64'), words: [], format: 'standard' })
    expect(endpoint.seen).toEqual([
      {
        method: 'POST',
        path: '/v1/audio/speech',
        authorization: null,
        body: { model: 'kokoro', voice: 'af_heart(2)+am_michael(1)', input: u?.say, response_format: 'mp3' },
      },
    ])
    expect(await allUsage(user.id)).toEqual([{ characters: 0, other_characters: u?.say.length, requests: 1 }])

    const keyed = await reader({ key: null })
    await withEndpoint(keyed.user.id, { model: 'kokoro', voices: ['af_heart'] }, endpoint.keyed)
    await saveKey(db(), keyed.user.id, 'compatible', STUB_ENDPOINT_KEY)
    endpoint.seen.length = 0
    expect((await speak(keyed.cookie, own(0))).status).toBe(200)
    expect(endpoint.seen[0]?.authorization).toBe(`Bearer ${STUB_ENDPOINT_KEY}`)
  })

  it('is a 404 when the endpoint has lost the voice, and a 503 while its model loads', async () => {
    quiet()
    const { user, cookie } = await reader()
    await withEndpoint(user.id, { model: 'kokoro', voices: ['af_heart', 'af_nobody'] })
    const gone = await speak(cookie, own(0, { voice: 'af_nobody' }))
    expect([gone.status, await gone.json()]).toEqual([404, { error: 'voice_gone' }])
    await raw`update ai_endpoints set speech_model = 'stub-down' where user_id = ${user.id}`
    const loading = await speak(cookie, own(0))
    expect([loading.status, await loading.json()]).toEqual([503, { error: 'busy' }])
  })

  it('refuses an endpoint on a private address as unreachable when the server doesn’t allow them', async () => {
    const errors = quiet()
    const { user, cookie } = await reader()
    await withEndpoint(user.id, { model: 'kokoro', voices: ['af_heart'] })
    config.aiEndpointPrivate = false
    const response = await speak(cookie, own(0))
    expect([response.status, await response.json()]).toEqual([502, { error: 'unreachable' }])
    expect(endpoint.seen).toEqual([])
    expect(errors.mock.calls.join('\n')).toContain('Your endpoint answered 0 (unreachable)')
  })

  it('counts every online voice toward the hour’s limit, and only ElevenLabs toward its cost', async () => {
    const { user, cookie } = await reader()
    await saveKey(db(), user.id, 'openai', openAiKey())
    const elevenLabs = 100_000
    const other = SPEECH_LIMIT.max - elevenLabs
    await raw`
      insert into speech_usage (user_id, minute, characters, other_characters, requests)
      values (${user.id}, date_trunc('minute', now()), ${elevenLabs}, ${other}, 900)`
    for (const body of [spanOf(0), openAi(0)]) {
      const response = await speak(cookie, body)
      expect([response.status, (await response.json()).error], JSON.stringify(body)).toEqual([429, 'rate'])
    }
    expect(calls).toEqual([])
    expect(await usageLast30Days(db(), user.id)).toBe(elevenLabs)
    const hourAgo = new Date(Date.now() - 60 * 60_000)
    expect((await usageSince(db(), user.id, hourAgo)).map((m) => m.characters)).toEqual([SPEECH_LIMIT.max])
  })
})

describe('keyVoicesState', () => {
  const request = (cookie: string | null) =>
    new Request(`${origin}/_serverFn/getKeyVoices`, { headers: cookie ? { cookie } : {} })

  it('lists OpenAI’s voices for a reader with an OpenAI key, and the endpoint’s when it has a speech model', async () => {
    const { user, cookie } = await reader({ key: null })
    expect(await keyVoicesState(request(cookie), BOOK)).toEqual({ state: 'ready', openai: null, endpoint: null })
    await saveKey(db(), user.id, 'openai', openAiKey())
    await raw`
      insert into ai_endpoints (user_id, base_url, model) values (${user.id}, 'https://kokoro.example:8880/v1', 'm')`
    expect(await keyVoicesState(request(cookie), BOOK)).toEqual({
      state: 'ready',
      openai: [...OPENAI_VOICES],
      endpoint: null,
    })
    await raw`
      update ai_endpoints set speech_model = 'kokoro', speech_voices = ${['af_heart', 'am_michael']}::text[]
      where user_id = ${user.id}`
    expect(await keyVoicesState(request(cookie), BOOK)).toEqual({
      state: 'ready',
      openai: [...OPENAI_VOICES],
      endpoint: { host: 'kokoro.example:8880', voices: ['af_heart', 'am_michael'] },
    })
    expect(calls).toEqual([])
  })

  it('is signed out without a session, and not found for a book the reader can’t open', async () => {
    const { cookie } = await reader()
    const other = await reader()
    expect(await keyVoicesState(request(null), BOOK)).toEqual({ state: 'signed_out' })
    expect(await keyVoicesState(request(cookie), 'no-such-book')).toEqual({ state: 'not_found' })
    expect(await keyVoicesState(request(cookie), 'Not A Slug')).toEqual({ state: 'not_found' })
    expect(await keyVoicesState(request(cookie), await privateBook(other.user.id))).toEqual({ state: 'not_found' })
  })
})
