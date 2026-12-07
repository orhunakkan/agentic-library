import OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import { compatibleClient } from '~/server/ai-endpoint/client'
import { BlockedAddress, ResponseTooLarge } from '~/server/ai-endpoint/guarded-fetch'
import { openAiClient } from '~/server/openai'
import { speechErrorCode, synthesizeWith } from '~/server/speech/openai-speech'
import { OPENAI_SPEECH_MODEL, OPENAI_VOICES } from '~/shared/read-aloud/openai-voices'

const apiError = (status: number, error: object, message?: string) =>
  OpenAI.APIError.generate(status, { error }, message, new Headers())

describe('speechErrorCode', () => {
  it('reads a rejected key from 401 and 403', () => {
    expect(speechErrorCode(apiError(401, { code: 'invalid_api_key' }, 'Incorrect API key provided.'))).toBe(
      'key_rejected',
    )
    expect(speechErrorCode(apiError(403, { message: 'Forbidden' }))).toBe('key_rejected')
  })

  it('reads an account out of credit from a 429 that says so, and any other 429 or a 503 as busy', () => {
    const quota = { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your quota.' }
    expect(speechErrorCode(apiError(429, quota))).toBe('no_credits')
    expect(speechErrorCode(apiError(429, { code: 'rate_limit_exceeded', message: 'Rate limit reached.' }))).toBe('busy')
    expect(speechErrorCode(apiError(503, { message: 'The model is loading' }))).toBe('busy')
  })

  it('reads a voice or model the server doesn’t have as gone', () => {
    expect(speechErrorCode(apiError(404, { message: 'Not found' }))).toBe('voice_gone')
    expect(speechErrorCode(apiError(400, { param: 'voice', message: 'Invalid value' }))).toBe('voice_gone')
    expect(speechErrorCode(apiError(400, { message: "Voice 'af_nobody' not found" }))).toBe('voice_gone')
    expect(speechErrorCode(apiError(400, { message: 'The model `tts-9` does not exist' }))).toBe('voice_gone')
    expect(speechErrorCode(apiError(400, { message: 'Input is empty' }))).toBe('failed')
    expect(speechErrorCode(apiError(400, { message: 'Unknown voice: af_nobody' }))).toBe('voice_gone')
    expect(speechErrorCode(apiError(400, { message: 'Invalid model kokoro-9' }))).toBe('voice_gone')
  })

  it('doesn’t take a 400 that only echoes text with “voice” or “model” in it as a voice that’s gone', () => {
    const echo = 'Input too long: "Her voice was a model of calm, and she spoke on."'
    expect(speechErrorCode(apiError(400, { message: echo }))).toBe('failed')
  })

  it('reads a refused address or a connection that failed as unreachable', () => {
    expect(speechErrorCode(new BlockedAddress('address'))).toBe('unreachable')
    expect(speechErrorCode(new BlockedAddress('redirect'))).toBe('unreachable')
    expect(speechErrorCode(new OpenAI.APIConnectionError({ message: 'socket hang up' }))).toBe('unreachable')
    expect(speechErrorCode(new OpenAI.APIConnectionTimeoutError())).toBe('unreachable')
  })

  it('reads anything else as failed', () => {
    expect(speechErrorCode(apiError(500, { message: 'boom' }))).toBe('failed')
    expect(speechErrorCode(apiError(422, { message: 'unprocessable' }))).toBe('failed')
    expect(speechErrorCode(new ResponseTooLarge())).toBe('failed')
    expect(speechErrorCode(new Error('odd'))).toBe('failed')
    expect(speechErrorCode('odd')).toBe('failed')
  })
})

describe('synthesizeWith', () => {
  const MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0x00, 0x01])
  const job = { model: OPENAI_SPEECH_MODEL, voice: 'marin', text: 'It is a truth universally acknowledged.' }

  function answering(answer: () => Response) {
    const seen: { url: string; body: unknown }[] = []
    const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), body: JSON.parse(String(init?.body)) })
      return answer()
    }) as typeof fetch
    return { seen, doFetch }
  }

  it('asks for MP3 of the text in the voice, and answers it as base64 with no timings', async () => {
    const { seen, doFetch } = answering(() => new Response(MP3, { headers: { 'content-type': 'audio/mpeg' } }))
    const client = openAiClient({ apiKey: 'sk-test', apiBase: 'https://api.example', timeoutMs: 1000, fetch: doFetch })
    const result = await synthesizeWith(client, job, new AbortController().signal)
    expect(result).toEqual({ ok: true, audio: Buffer.from(MP3).toString('base64'), alignment: null })
    expect(seen).toEqual([
      {
        url: 'https://api.example/v1/audio/speech',
        body: { model: OPENAI_SPEECH_MODEL, voice: 'marin', input: job.text, response_format: 'mp3' },
      },
    ])
  })

  it('answers the error’s code and status, never its message', async () => {
    const { doFetch } = answering(() =>
      Response.json({ error: { message: `Voice not found for ${job.text}` } }, { status: 400 }),
    )
    const client = compatibleClient({ endpoint: { baseUrl: 'http://kokoro/v1' }, apiKey: null, fetch: doFetch })
    const result = await synthesizeWith(client, { ...job, voice: 'af_nobody' }, new AbortController().signal)
    expect(result).toEqual({ ok: false, status: 400, code: 'voice_gone' })
  })

  it('answers an empty body as failed', async () => {
    const { doFetch } = answering(() => new Response(new Uint8Array(0)))
    const client = compatibleClient({ endpoint: { baseUrl: 'http://kokoro/v1' }, apiKey: null, fetch: doFetch })
    expect(await synthesizeWith(client, job, new AbortController().signal)).toEqual({
      ok: false,
      status: 200,
      code: 'failed',
    })
  })

  it('answers a refused address as unreachable, with no status', async () => {
    const refusing = (async () => {
      throw new BlockedAddress('address')
    }) as typeof fetch
    const client = compatibleClient({ endpoint: { baseUrl: 'http://10.0.0.5/v1' }, apiKey: null, fetch: refusing })
    expect(await synthesizeWith(client, job, new AbortController().signal)).toEqual({
      ok: false,
      status: 0,
      code: 'unreachable',
    })
  })
})

describe('OpenAI’s voices', () => {
  it('are the ones OpenAI’s speech guide lists for gpt-4o-mini-tts', () => {
    expect(OPENAI_SPEECH_MODEL).toBe('gpt-4o-mini-tts')
    expect([...OPENAI_VOICES].sort()).toEqual([
      'alloy',
      'ash',
      'ballad',
      'cedar',
      'coral',
      'echo',
      'fable',
      'marin',
      'nova',
      'onyx',
      'sage',
      'shimmer',
      'verse',
    ])
  })
})
