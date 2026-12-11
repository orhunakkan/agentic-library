import OpenAI from 'openai'
import { beforeEach, describe, expect, it } from 'vitest'
import { COMPATIBLE_TIMEOUT_MS, compatibleClient, compatibleErrorCode } from '~/server/ai-endpoint/client'
import { BlockedAddress } from '~/server/ai-endpoint/guarded-fetch'
import { metricsText, resetMetrics } from '~/server/metrics'

const BASE = 'http://localhost:11434/v1'

/** A fetch that answers every call with `answer`, and remembers each URL and its headers. */
function answering(answer: () => Response) {
  const calls: { url: string; headers: Headers }[] = []
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) })
    return answer()
  }) as typeof fetch
  return { calls, doFetch }
}

const completion = () =>
  Response.json({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'llama3',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
  })

const ask = (client: OpenAI) =>
  client.chat.completions.create({ model: 'llama3', messages: [{ role: 'user', content: 'Hi' }] })

describe('compatibleClient', () => {
  it('calls the saved base with the key as a bearer token', async () => {
    const { calls, doFetch } = answering(completion)
    await ask(compatibleClient({ endpoint: { baseUrl: BASE }, apiKey: 'sk-local', fetch: doFetch }))
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/chat/completions`])
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer sk-local')
  })

  it('sends no Authorization header without a key, though the SDK wants one', async () => {
    const { calls, doFetch } = answering(completion)
    await ask(compatibleClient({ endpoint: { baseUrl: BASE }, apiKey: null, fetch: doFetch }))
    expect(calls[0]?.headers.has('authorization')).toBe(false)
  })

  it('reads nothing from the environment and never retries', async () => {
    const { calls, doFetch } = answering(() => Response.json({ error: { message: 'down' } }, { status: 500 }))
    const client = compatibleClient({ endpoint: { baseUrl: BASE }, apiKey: null, fetch: doFetch })
    await expect(ask(client)).rejects.toBeInstanceOf(OpenAI.APIError)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.headers.has('openai-organization')).toBe(false)
    expect(calls[0]?.headers.has('openai-project')).toBe(false)
    expect(client.timeout).toBe(COMPATIBLE_TIMEOUT_MS)
    expect(COMPATIBLE_TIMEOUT_MS).toBe(10 * 60_000)
  })

  it('takes a shorter timeout when the caller gives one, as speech does', () => {
    const client = compatibleClient({ endpoint: { baseUrl: BASE }, apiKey: null, fetch, timeoutMs: 25_000 })
    expect(client.timeout).toBe(25_000)
  })
})

describe('compatibleErrorCode', () => {
  it('reads a connection failure or a refused address as unreachable', async () => {
    const refusing = (async () => {
      throw new BlockedAddress('address')
    }) as typeof fetch
    const blocked = await ask(compatibleClient({ endpoint: { baseUrl: BASE }, apiKey: null, fetch: refusing })).catch(
      (e) => e,
    )
    expect(blocked).toBeInstanceOf(OpenAI.APIConnectionError)
    expect(compatibleErrorCode(blocked)).toBe('unreachable')
    expect(compatibleErrorCode(new BlockedAddress('redirect'))).toBe('unreachable')
    expect(compatibleErrorCode(new OpenAI.APIConnectionError({ cause: new TypeError('fetch failed') }))).toBe(
      'unreachable',
    )
  })

  it('reads an API error as GPT’s are read, and a reader’s stop as nothing', () => {
    const apiError = (status: number) =>
      OpenAI.APIError.generate(status, { error: { message: 'x' } }, 'x', new Headers())
    expect(compatibleErrorCode(apiError(401))).toBe('key_rejected')
    expect(compatibleErrorCode(apiError(429))).toBe('busy')
    expect(compatibleErrorCode(apiError(503))).toBe('busy')
    expect(compatibleErrorCode(new OpenAI.APIUserAbortError())).toBeNull()
    expect(compatibleErrorCode(new Error('odd'))).toBe('failed')
  })
})

describe('compatibleClient’s metrics', () => {
  beforeEach(() => {
    resetMetrics()
  })

  it('counts a call the endpoint fails in folio_ai_requests_total as an error, under endpoint', async () => {
    const { doFetch } = answering(() => new Response('{}', { status: 500 }))
    const client = compatibleClient({ endpoint: { baseUrl: BASE }, apiKey: null, fetch: doFetch })
    await expect(client.models.list()).rejects.toThrow()
    expect(await metricsText()).toContain('folio_ai_requests_total{provider="endpoint",outcome="error"} 1')
  })
})
