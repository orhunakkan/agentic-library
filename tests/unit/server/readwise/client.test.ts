import { describe, expect, it } from 'vitest'
import { checkReadwiseKey, readwiseKeyProblem, retryAfterSeconds } from '~/server/readwise/client'
import { readwiseKey, readwiseStub, STUB_READWISE_KEYS } from '../../../stubs/readwise-stub'

const BASE = 'https://readwise.test'
const KEY = readwiseKey('', 'unit')

function answering(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return response()
  }) as typeof fetch
  return { calls, fetchFn }
}

describe('readwiseKeyProblem', () => {
  it('takes 20 to 100 letters and digits, and nothing else', () => {
    expect(readwiseKeyProblem(KEY)).toBeNull()
    expect(readwiseKeyProblem('a'.repeat(20))).toBeNull()
    expect(readwiseKeyProblem('Z9'.repeat(50))).toBeNull()
    expect(readwiseKeyProblem('a'.repeat(19))).toBe('shape')
    expect(readwiseKeyProblem('a'.repeat(101))).toBe('shape')
    expect(readwiseKeyProblem(`${'a'.repeat(20)} b`)).toBe('shape')
    expect(readwiseKeyProblem('sk-ant-api03-a-test-key-that-is-long-enough')).toBe('shape')
    expect(readwiseKeyProblem('')).toBe('shape')
  })
})

describe('checkReadwiseKey', () => {
  it('asks the auth endpoint with the token, refusing redirects; 204 is valid', async () => {
    const { calls, fetchFn } = answering(() => new Response(null, { status: 204 }))
    expect(await checkReadwiseKey(KEY, { fetch: fetchFn, base: BASE })).toEqual({ result: 'valid', status: 204 })
    expect(calls[0]?.url).toBe(`${BASE}/api/v2/auth/`)
    expect(calls[0]?.init.method ?? 'GET').toBe('GET')
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe(`Token ${KEY}`)
    expect(calls[0]?.init.redirect).toBe('error')
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal)
  })

  it('calls a 401 or a 403 rejected', async () => {
    for (const status of [401, 403]) {
      const { fetchFn } = answering(() => new Response('{}', { status }))
      expect(await checkReadwiseKey(KEY, { fetch: fetchFn, base: BASE })).toEqual({ result: 'rejected', status })
    }
  })

  it('calls any other answer unavailable, with its status', async () => {
    for (const status of [200, 404, 429, 500, 502]) {
      const { fetchFn } = answering(() => new Response('{}', { status }))
      expect(await checkReadwiseKey(KEY, { fetch: fetchFn, base: BASE })).toEqual({ result: 'unavailable', status })
    }
  })

  it('calls a network error unavailable, with no status', async () => {
    const throwing = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    expect(await checkReadwiseKey(KEY, { fetch: throwing, base: BASE })).toEqual({ result: 'unavailable' })
  })

  it('uses READWISE_API_BASE when no base is given', async () => {
    const { calls, fetchFn } = answering(() => new Response(null, { status: 204 }))
    await checkReadwiseKey(KEY, { fetch: fetchFn })
    expect(calls[0]?.url).toBe('https://readwise.io/api/v2/auth/')
  })

  it('agrees with the stub about its valid, rejected and down tokens', async () => {
    const stub = (async (url: RequestInfo | URL, init?: RequestInit) =>
      readwiseStub(new Request(String(url), init))) as typeof fetch
    const check = (key: string) => checkReadwiseKey(key, { fetch: stub, base: BASE })
    expect((await check(readwiseKey())).result).toBe('valid')
    expect((await check(readwiseKey(STUB_READWISE_KEYS.rejected))).result).toBe('rejected')
    expect((await check(readwiseKey(STUB_READWISE_KEYS.down))).result).toBe('unavailable')
  })
})

describe('retryAfterSeconds', () => {
  const NOW = Date.parse('2026-12-02T10:00:00Z')

  it('reads a number of seconds', () => {
    expect(retryAfterSeconds('120', NOW)).toBe(120)
    expect(retryAfterSeconds(' 5 ', NOW)).toBe(5)
  })

  it('reads an HTTP date as the seconds until it', () => {
    expect(retryAfterSeconds('Wed, 02 Dec 2026 10:03:00 GMT', NOW)).toBe(180)
  })

  it('waits 60 seconds when the header is missing, unreadable or in the past', () => {
    expect(retryAfterSeconds(null, NOW)).toBe(60)
    expect(retryAfterSeconds('soon', NOW)).toBe(60)
    expect(retryAfterSeconds('0', NOW)).toBe(60)
    expect(retryAfterSeconds('Wed, 02 Dec 2026 09:00:00 GMT', NOW)).toBe(60)
  })

  it('waits a day at most', () => {
    expect(retryAfterSeconds('9999999', NOW)).toBe(24 * 60 * 60)
  })
})
