import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CutPiece } from '~/server/audiobooks/pieces'
import { readWords, type Stretch, type TranscribeTarget, transcribePiece } from '~/server/audiobooks/transcribe'
import { metricsText, resetMetrics } from '~/server/metrics'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import {
  answerOpenAiTranscriptions,
  openAiKey,
  openAiStub,
  STUB_OPENAI_KEYS,
  stubOpenAiTranscriptions,
} from '../../../stubs/openai-stub'
import { type SeenTranscription, WHISPER_ANSWER } from '../../../stubs/transcription'

/** A whole five-minute piece from the start of a file. */
const WHOLE: Stretch = { startMs: 0, endMs: 300_000, cutFromMs: 0, cutToMs: 300_000, timed: true }

const said = (words: ReturnType<typeof readWords>) =>
  Array.isArray(words) ? words.map(({ text, startMs, endMs }) => [text, startMs, endMs]) : words

describe('readWords', () => {
  it('joins whisper.cpp’s tokens into words, even a word split between two segments', () => {
    expect(said(readWords(WHISPER_ANSWER, WHOLE))).toEqual([
      ['It', 100, 400],
      ['was', 400, 800],
      ['a', 800, 1000],
      ['stormy', 1000, 2600],
      ['night.', 2600, 3400],
      ['Nobody', 4000, 4800],
      ['came.', 4800, 5600],
    ])
  })

  it('takes a list of whole words first, as other servers give', () => {
    const answer = {
      text: 'Once upon',
      words: [
        { word: 'Once', start: 1, end: 1.5 },
        { word: 'upon', start: 1.5, end: 2 },
      ],
      segments: [{ start: 0, end: 9, text: 'Other' }],
    }
    expect(said(readWords(answer, WHOLE))).toEqual([
      ['Once', 1000, 1500],
      ['upon', 1500, 2000],
    ])
  })

  it('keeps a segment’s words apart when none of the answer’s words starts with a space', () => {
    const words = [
      { word: 'Once', start: 1, end: 1.5 },
      { word: 'upon', start: 1.5, end: 2 },
    ]
    expect(said(readWords({ segments: [{ start: 1, end: 2, text: 'Once upon', words }] }, WHOLE))).toEqual([
      ['Once', 1000, 1500],
      ['upon', 1500, 2000],
    ])
  })

  it('never joins tokens of a script without spaces, nor one to a word before it', () => {
    const words = ['GPT', '吾輩', 'は', '猫', 'です'].map((word, i) => ({ word, start: i, end: i + 1 }))
    const segments = [{ start: 0, end: 5, text: 'GPT吾輩は猫です', words: [{ word: ' ', start: 0, end: 0 }, ...words] }]
    expect(said(readWords({ segments }, WHOLE))).toEqual([
      ['GPT', 0, 1000],
      ['吾輩', 1000, 2000],
      ['は', 2000, 3000],
      ['猫', 3000, 4000],
      ['です', 4000, 5000],
    ])
  })

  it('spreads a segment’s words over it by their length when it has no words of its own', () => {
    const segments = [
      { start: 10, end: 20, text: ' A bcd efghij' },
      { start: 20, end: 24, text: '猫だ' },
    ]
    expect(said(readWords({ segments }, WHOLE))).toEqual([
      ['A', 10_000, 11_000],
      ['bcd', 11_000, 14_000],
      ['efghij', 14_000, 20_000],
      ['猫', 20_000, 22_000],
      ['だ', 22_000, 24_000],
    ])
  })

  it('counts times from where the piece was cut, and keeps only words whose middle is in its own stretch', () => {
    const stretch: Stretch = { startMs: 300_000, endMs: 600_000, cutFromMs: 297_990, cutToMs: 602_000, timed: true }
    const words = [
      { word: 'before', start: 1, end: 1.9 },
      { word: 'across', start: 1.9, end: 2.3 },
      { word: 'inside', start: 100, end: 101 },
      { word: 'over', start: 301.8, end: 302.1 },
      { word: 'after', start: 302.5, end: 303 },
    ]
    expect(said(readWords({ words }, stretch))).toEqual([
      ['across', 300_000, 300_290],
      ['inside', 397_990, 398_990],
      ['over', 599_790, 600_000],
    ])
  })

  it('keeps times in order and inside the stretch, and gives a token with none the time of the one before', () => {
    const stretch: Stretch = { ...WHOLE, endMs: 10_000, cutToMs: 10_000 }
    const words = [
      { word: ' one', start: 2, end: 3 },
      { word: ' two', start: -0.01, end: -0.01 },
      { word: ' three', start: 2.5, end: 2.2 },
      { word: ' four', start: 9, end: 30 },
    ]
    expect(said(readWords({ segments: [{ start: 0, end: 10, words }] }, stretch))).toEqual([
      ['one', 2000, 3000],
      ['two', 3000, 3000],
      ['three', 3000, 3000],
      ['four', 9000, 10_000],
    ])
  })

  it('drops what Postgres can’t store from a word, and a word left empty', () => {
    const words = [
      { word: 'a\u0000b\ud800', start: 1, end: 2 },
      { word: ' \u0000 ', start: 2, end: 3 },
      { word: 7, start: 3, end: 4 },
      { word: 'late', start: 'x', end: 4 },
      null,
    ]
    expect(said(readWords({ words }, WHOLE))).toEqual([['ab', 1000, 2000]])
  })

  it('spreads an answer without times over its piece, when times weren’t asked for', () => {
    const stretch: Stretch = { startMs: 20_000, endMs: 30_000, cutFromMs: 20_000, cutToMs: 30_000, timed: false }
    expect(said(readWords({ text: ' One three ', languages: [{ code: 'en' }] }, stretch))).toEqual([
      ['One', 20_000, 23_750],
      ['three', 23_750, 30_000],
    ])
  })

  it('keeps every word of an answer without times, though the piece was cut a frame early', () => {
    const stretch: Stretch = { startMs: 20_000, endMs: 40_000, cutFromMs: 19_955, cutToMs: 40_000, timed: false }
    const text = `I ${'remember '.repeat(66)}`
    const words = readWords({ text }, stretch)
    expect(words).toHaveLength(67)
    expect(Array.isArray(words) && words[0]).toMatchObject({ text: 'I', startMs: 20_000 })
  })

  it('says when a server that should give times gave only text', () => {
    expect(readWords({ text: 'Once upon a time.' }, WHOLE)).toBe('no_times')
    expect(readWords({ text: 'Once upon a time.', segments: [{ text: 'Once' }] }, WHOLE)).toBe('no_times')
  })

  it('answers no words for a piece without speech', () => {
    expect(readWords({ text: ' \n', segments: [] }, WHOLE)).toEqual([])
    expect(readWords({ text: '' }, { ...WHOLE, timed: false })).toEqual([])
  })

  it('answers null for what isn’t a transcription', () => {
    for (const value of [null, 'text', [], {}, { error: 'failed to read audio data' }, { text: 7 }])
      expect(readWords(value, WHOLE)).toBeNull()
  })
})

const bytes = new Uint8Array([0xff, 0xfb, 0, 13, 10])
const PIECE: CutPiece & { endMs: number } = {
  bytes,
  name: 'piece.mp3',
  mediaType: 'audio/mpeg',
  startMs: 0,
  endMs: 300_000,
}
const OWN = { startMs: 0, endMs: 300_000 }
const never = new AbortController().signal

let server: CompatibleStub
let local: TranscribeTarget
const OPENAI: TranscribeTarget = { source: 'openai', model: 'gpt-transcribe', timed: false }

beforeAll(async () => {
  server = await startCompatibleStub()
  local = { source: 'server', baseUrl: server.base, model: 'whisper-1', timed: true }
})
afterAll(() => server.close())
beforeEach(() => {
  server.seen.length = 0
  server.transcribe = () => ({ body: WHISPER_ANSWER })
  answerOpenAiTranscriptions()
  resetMetrics()
  vi.stubGlobal('fetch', (async (input, init) => openAiStub(new Request(input, init))) as typeof fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const onServer = (language: string | null = 'en', signal = never) =>
  transcribePiece(local, { ...OWN, cut: PIECE, cutToMs: PIECE.endMs }, language, null, signal)
const onOpenAi = (key = openAiKey(), language: string | null = 'en') =>
  transcribePiece(OPENAI, { ...OWN, cut: PIECE, cutToMs: PIECE.endMs }, language, key, never)

describe('transcribePiece', () => {
  it('asks this server’s own service for words with times, with no key', async () => {
    const answer = await onServer()
    expect(answer).toMatchObject({ ok: true })
    expect(answer.ok && answer.words.map((word) => word.text)).toContain('stormy')
    expect(server.seen).toEqual([
      {
        method: 'POST',
        path: '/v1/audio/transcriptions',
        authorization: null,
        body: {
          fields: {
            model: 'whisper-1',
            language: 'en',
            response_format: 'verbose_json',
            'timestamp_granularities[]': 'word',
          },
          file: { name: 'piece.mp3', type: 'audio/mpeg', bytes: bytes.length },
        } satisfies SeenTranscription,
      },
    ])
    expect((await metricsText()).split('\n').filter((line) => line.startsWith('folio_ai_requests_total'))).toEqual([
      'folio_ai_requests_total{provider="endpoint",outcome="ok"} 1',
    ])
  })

  it('asks OpenAI for text, with the reader’s key and the languages it may be in', async () => {
    answerOpenAiTranscriptions(() => ({ body: { text: 'Once upon' } }))
    expect(await onOpenAi()).toEqual({
      ok: true,
      words: [
        { text: 'Once', startMs: 0, endMs: 150_000 },
        { text: 'upon', startMs: 150_000, endMs: 300_000 },
      ],
    })
    expect(stubOpenAiTranscriptions().map((request) => request.fields)).toEqual([
      { model: 'gpt-transcribe', response_format: 'json', 'languages[]': 'en' },
    ])
  })

  it('names a language only when Whisper knows it, and Bokmål as Norwegian', async () => {
    await onServer('nb')
    await onServer('ga')
    await onServer(null)
    const fields = server.seen.map((request) => (request.body as SeenTranscription).fields)
    expect(fields.map((field) => field.language)).toEqual(['no', undefined, undefined])
    await onOpenAi(openAiKey(), 'ga')
    expect(stubOpenAiTranscriptions()[0]?.fields).not.toHaveProperty('languages[]')
  })

  it('sends nothing for a piece with no sound, which has no words', async () => {
    const silent = { ...OWN, cut: { ...PIECE, bytes: new Uint8Array(0) }, cutToMs: 300_000 }
    expect(await transcribePiece(local, silent, 'en', null, never)).toEqual({ ok: true, words: [] })
    expect(server.seen).toEqual([])
  })

  it.each([
    [400, 'bad_audio', false],
    [401, 'key_rejected', false],
    [404, 'no_model', false],
    [408, 'busy', true],
    [413, 'bad_audio', false],
    [422, 'bad_audio', false],
    [429, 'busy', true],
    [500, 'busy', true],
    [503, 'busy', true],
  ] as const)('reads a %i from the server as %s, trying again: %s', async (status, problem, retry) => {
    server.transcribe = () => ({ status, body: { error: 'Once upon a secret time' } })
    expect(await onServer()).toEqual({ ok: false, problem, retry })
    expect(server.seen).toHaveLength(1)
    const logged = vi.mocked(console.error).mock.calls.flat().join(' ')
    expect(logged).toContain(String(status))
    expect(logged).not.toContain('secret')
  })

  it('says when the server gave text with no times, and tries again after what isn’t an answer', async () => {
    server.transcribe = () => ({ body: { text: 'Once upon a time' } })
    expect(await onServer()).toEqual({ ok: false, problem: 'no_times', retry: false })
    server.transcribe = () => ({ body: { error: 'odd' } })
    expect(await onServer()).toEqual({ ok: false, problem: 'failed', retry: true })
  })

  it.each([
    [STUB_OPENAI_KEYS.rejected, 'key_rejected', false],
    [STUB_OPENAI_KEYS.billing, 'billing', false],
    [STUB_OPENAI_KEYS.rateLimited, 'busy', true],
    [STUB_OPENAI_KEYS.down, 'busy', true],
  ] as const)('reads OpenAI’s %s as %s, trying again: %s, and asks once', async (ending, problem, retry) => {
    expect(await onOpenAi(openAiKey(ending))).toEqual({ ok: false, problem, retry })
    expect(stubOpenAiTranscriptions()).toHaveLength(1)
  })

  it('tries again when nothing answers, at either', async () => {
    const nobody: TranscribeTarget = {
      ...(local as TranscribeTarget & { source: 'server' }),
      baseUrl: 'http://127.0.0.1:9/v1',
    }
    const sent = { ...OWN, cut: PIECE, cutToMs: PIECE.endMs }
    expect(await transcribePiece(nobody, sent, 'en', null, never)).toEqual({
      ok: false,
      problem: 'unreachable',
      retry: true,
    })
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed')
    })
    expect(await onOpenAi()).toEqual({ ok: false, problem: 'unreachable', retry: true })
  })

  it('hangs up when it is stopped, and logs nothing', async () => {
    const stop = new AbortController()
    let hungUp = false
    server.transcribe = async (_request, signal) => {
      stop.abort()
      await new Promise((done) => signal.addEventListener('abort', done))
      hungUp = true
      return { body: {} }
    }
    expect(await onServer('en', stop.signal)).toEqual({ ok: false, problem: 'failed', retry: true })
    await vi.waitFor(() => expect(hungUp).toBe(true))
    expect(console.error).not.toHaveBeenCalled()
  })
})
