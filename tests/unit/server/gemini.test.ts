import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkGeminiKey,
  GeminiResponseError,
  geminiClient,
  geminiErrorCode,
  interactionAnswer,
  isGeminiKeyShape,
} from '~/server/gemini'
import { metricsText, resetMetrics } from '~/server/metrics'

const AUTH_KEY = 'AQ.Ab8RN6-example-key-0123456789abcdef'
const STD_KEY = 'AIzaSyExampleKey0123456789abcdefghijk'

const respond =
  (status: number, body: unknown = {}) =>
  async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })

describe('isGeminiKeyShape', () => {
  it('accepts AQ. auth keys and AIza standard keys of 20–300 characters without whitespace', () => {
    expect(isGeminiKeyShape(AUTH_KEY)).toBe(true)
    expect(isGeminiKeyShape(STD_KEY)).toBe(true)
    expect(isGeminiKeyShape('AQ.short')).toBe(false)
    expect(isGeminiKeyShape('AIzaShort')).toBe(false)
    expect(isGeminiKeyShape(`AQ.${'a'.repeat(298)}`)).toBe(false)
    expect(isGeminiKeyShape('AQ.key with spaces inside it')).toBe(false)
    expect(isGeminiKeyShape('sk-proj-example-key-0123456789abcdef')).toBe(false)
    expect(isGeminiKeyShape('sk-ant-api03-example-key-0123456789')).toBe(false)
  })
})

describe('checkGeminiKey', () => {
  it('sends the key in x-goog-api-key to /v1/models?pageSize=1 on the configured base', async () => {
    let seen: { url: string; headers: Record<string, string>; redirect?: string } | undefined
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, redirect: init.redirect }
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    expect(await checkGeminiKey(AUTH_KEY, 'https://gemini.example', fetchFn)).toEqual({ result: 'valid', status: 200 })
    expect(seen).toEqual({
      url: 'https://gemini.example/v1/models?pageSize=1',
      headers: { 'x-goog-api-key': AUTH_KEY },
      redirect: 'error',
    })
  })

  it('maps 401, 403 and 400 API_KEY_INVALID to rejected, and anything else to unavailable', async () => {
    expect(await checkGeminiKey(AUTH_KEY, 'x', respond(401))).toEqual({ result: 'rejected', status: 401 })
    expect(await checkGeminiKey(AUTH_KEY, 'x', respond(403))).toEqual({ result: 'rejected', status: 403 })
    expect(
      await checkGeminiKey(
        STD_KEY,
        'x',
        respond(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }),
      ),
    ).toEqual({ result: 'rejected', status: 400 })
    expect(await checkGeminiKey(STD_KEY, 'x', respond(400, { error: { message: 'bad param' } }))).toEqual({
      result: 'unavailable',
      status: 400,
    })
    expect(await checkGeminiKey(AUTH_KEY, 'x', respond(429))).toEqual({ result: 'unavailable', status: 429 })
    expect(await checkGeminiKey(AUTH_KEY, 'x', respond(500))).toEqual({ result: 'unavailable', status: 500 })
    const failing = async () => {
      throw new TypeError('fetch failed')
    }
    expect(await checkGeminiKey(AUTH_KEY, 'x', failing)).toEqual({ result: 'unavailable' })
  })
})

describe('geminiClient', () => {
  it('sends requests to the configured base with the given key, ignoring environment keys', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'AQ.from-env-should-not-be-used-12345')
    vi.stubEnv('GOOGLE_API_KEY', 'AIzaFromEnvShouldNotBeUsed1234567890')
    let seen: { url: string; key: string | null } | undefined
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      seen = { url: request.url, key: request.headers.get('x-goog-api-key') }
      return Response.json({
        id: 'int_1',
        status: 'completed',
        model: 'gemini-helium',
        steps: [{ type: 'model_output', content: [{ type: 'text', text: 'ok' }] }],
      })
    }) as typeof fetch
    const client = geminiClient({
      apiKey: AUTH_KEY,
      apiBase: 'https://gemini.example',
      timeoutMs: 1_000,
      fetch: fetchFn,
    })
    const interaction = await client.interactions.create({ model: 'gemini-helium', input: 'hi', store: false })
    expect(seen).toEqual({ url: 'https://gemini.example/v1/interactions', key: AUTH_KEY })
    expect(interaction.output_text).toBe('ok')
  })
})

describe('interactionAnswer', () => {
  it('joins text parts from model_output steps and reports token usage', () => {
    expect(
      interactionAnswer({
        status: 'completed',
        steps: [
          { type: 'thought', signature: 'sig' },
          {
            type: 'model_output',
            content: [
              { type: 'text', text: 'Hello ' },
              { type: 'text', text: 'world.' },
            ],
          },
        ],
        usage: { total_input_tokens: 120, total_output_tokens: 15 },
      }),
    ).toEqual({ text: 'Hello world.', inputTokens: 120, outputTokens: 15 })
  })

  it('returns null text when the interaction was cancelled, failed, or errored on output', () => {
    expect(interactionAnswer({ status: 'cancelled', steps: [], usage: { total_input_tokens: 10 } })).toEqual({
      text: null,
      inputTokens: 10,
      outputTokens: 0,
    })
    expect(
      interactionAnswer({
        status: 'completed',
        steps: [{ type: 'model_output', error: { code: 3, message: 'safety' } }],
        usage: undefined,
      }),
    ).toEqual({ text: null, inputTokens: 0, outputTokens: 0 })
  })
})

const httpError = (status: number, message: string, error?: unknown) =>
  Object.assign(new Error(message), { status, error })

describe('geminiErrorCode', () => {
  it('reads a rejected key from 401, 403, and 400 API_KEY_INVALID', () => {
    expect(geminiErrorCode(httpError(401, 'Unauthorized'))).toBe('key_rejected')
    expect(geminiErrorCode(httpError(403, 'Permission denied'))).toBe('key_rejected')
    expect(geminiErrorCode(httpError(400, 'API key not valid. Please pass a valid API key.'))).toBe('key_rejected')
  })

  it('reads billing errors from 402 or billing-related 429s, and other 429s as busy', () => {
    expect(geminiErrorCode(httpError(402, 'Payment required'))).toBe('billing')
    expect(geminiErrorCode(httpError(429, 'Billing account is not active'))).toBe('billing')
    expect(geminiErrorCode(httpError(429, 'Resource exhausted: rate limit exceeded'))).toBe('busy')
  })

  it('reads 5xx as busy', () => {
    expect(geminiErrorCode(httpError(500, 'Internal error'))).toBe('busy')
    expect(geminiErrorCode(httpError(503, 'Service unavailable'))).toBe('busy')
  })

  it('reads context-length errors as too_long and other 400s as failed', () => {
    expect(geminiErrorCode(httpError(413, 'Payload too large'))).toBe('too_long')
    expect(geminiErrorCode(httpError(400, 'The input token count exceeds the maximum number of tokens allowed.'))).toBe(
      'too_long',
    )
    expect(geminiErrorCode(httpError(400, 'Invalid argument'))).toBe('failed')
  })

  it('reads errors sent inside the stream by their code or message', () => {
    expect(geminiErrorCode(new GeminiResponseError('resource_exhausted', 'rate limit'))).toBe('busy')
    expect(geminiErrorCode(new GeminiResponseError('gateway_timeout', 'timeout'))).toBe('busy')
    expect(geminiErrorCode(new GeminiResponseError('unauthenticated', 'bad key'))).toBe('key_rejected')
    expect(geminiErrorCode(new GeminiResponseError('invalid_argument', 'exceeds the maximum number of tokens'))).toBe(
      'too_long',
    )
    expect(geminiErrorCode(new GeminiResponseError('billing_not_active', 'billing'))).toBe('billing')
    expect(geminiErrorCode(new GeminiResponseError(null, 'unknown'))).toBe('failed')
  })

  it('reads aborted requests as null and unknown errors as failed', () => {
    const abort = Object.assign(new Error('aborted'), { name: 'APIUserAbortError' })
    expect(geminiErrorCode(abort)).toBeNull()
    expect(geminiErrorCode(new DOMException('Aborted', 'AbortError'))).toBeNull()
    expect(geminiErrorCode(new TypeError('boom'))).toBe('failed')
  })
})

describe('geminiClient’s metrics', () => {
  beforeEach(() => {
    resetMetrics()
  })

  it('counts a call refused for its key in folio_ai_requests_total as auth', async () => {
    const client = geminiClient({
      apiKey: AUTH_KEY,
      apiBase: 'https://gemini.example',
      timeoutMs: 1_000,
      fetch: respond(403, { error: { code: 403, message: 'Forbidden' } }),
    })
    await expect(
      client.interactions.create(
        { model: 'gemini-helium', input: 'hi', store: false },
        { retries: { strategy: 'none' } },
      ),
    ).rejects.toThrow()
    expect(await metricsText()).toContain('folio_ai_requests_total{provider="gemini",outcome="auth"} 1')
  })
})
