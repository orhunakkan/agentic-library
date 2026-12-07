import { describe, expect, it } from 'vitest'
import { checkEndpoint, listSpeechVoices } from '~/server/ai-endpoint/check'
import { BlockedAddress } from '~/server/ai-endpoint/guarded-fetch'

const BASE = 'https://models.example.com/v1'

/** A fetch that answers every call with `answer`, and remembers what it was sent. */
function answering(answer: () => Response | Promise<Response>) {
  const calls: { url: string; headers: Headers }[] = []
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) })
    return answer()
  }) as typeof fetch
  return { calls, doFetch }
}

const list = (...ids: string[]) => Response.json({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) })

describe('checkEndpoint', () => {
  it('asks for the model list, with the key as a bearer token, and finds the model in it', async () => {
    const { calls, doFetch } = answering(() => list('llama3', 'qwen3'))
    expect(await checkEndpoint(BASE, 'sk-local', 'qwen3', doFetch)).toEqual({ result: 'listed' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(`${BASE}/models`)
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer sk-local')
    expect(calls[0]?.headers.get('accept')).toBe('application/json')
  })

  it('sends no Authorization header without a key', async () => {
    const { calls, doFetch } = answering(() => list('llama3'))
    await checkEndpoint(BASE, null, 'llama3', doFetch)
    expect(calls[0]?.headers.has('authorization')).toBe(false)
  })

  it('says a model the list leaves out, or a list it can’t read, is unlisted', async () => {
    expect(await checkEndpoint(BASE, null, 'mistral', answering(() => list('llama3')).doFetch)).toEqual({
      result: 'unlisted',
    })
    for (const body of ['not json', '{"data": "none"}', '[]', 'null', '{"data": [null, 7, {"name": "mistral"}]}'])
      expect(await checkEndpoint(BASE, null, 'mistral', answering(() => new Response(body)).doFetch), body).toEqual({
        result: 'unlisted',
      })
    const huge = new Response('x', { headers: { 'content-length': String(8 * 1024 * 1024) } })
    expect(await checkEndpoint(BASE, null, 'mistral', answering(() => huge).doFetch)).toEqual({ result: 'unlisted' })
  })

  it('reads 401 and 403 as a refused key, and any other answer as unreachable', async () => {
    for (const status of [401, 403])
      expect(await checkEndpoint(BASE, 'k', 'm', answering(() => new Response('no', { status })).doFetch)).toEqual({
        result: 'rejected',
      })
    for (const status of [204, 404, 429, 500, 503])
      expect(
        await checkEndpoint(BASE, 'k', 'm', answering(() => new Response(null, { status })).doFetch),
        String(status),
      ).toEqual({ result: 'unreachable' })
  })

  it('says why the guard refused, and reads any other failure as unreachable', async () => {
    const refusing = answering(() => {
      throw new BlockedAddress('own_host')
    })
    expect(await checkEndpoint(BASE, null, 'm', refusing.doFetch)).toEqual({ result: 'blocked', reason: 'own_host' })
    const failing = answering(() => {
      throw new TypeError('fetch failed')
    })
    expect(await checkEndpoint(BASE, null, 'm', failing.doFetch)).toEqual({ result: 'unreachable' })
  })
})

describe('listSpeechVoices', () => {
  const voices = (body: unknown) => () => Response.json(body)

  it('asks Kokoro-FastAPI’s voice list, with the key when there is one, and keeps its voices', async () => {
    const { calls, doFetch } = answering(voices({ voices: ['af_heart', 'am_michael'] }))
    expect(await listSpeechVoices(BASE, 'sk-local', doFetch)).toEqual(['af_heart', 'am_michael'])
    expect(calls[0]?.url).toBe(`${BASE}/audio/voices`)
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer sk-local')
    const keyless = answering(voices({ voices: ['af_heart'] }))
    await listSpeechVoices(BASE, null, keyless.doFetch)
    expect(keyless.calls[0]?.headers.has('authorization')).toBe(false)
  })

  it('keeps the first 50 names a voice may have, once each, and leaves out the rest', async () => {
    const many = Array.from({ length: 60 }, (_, i) => `v${i}`)
    const odd = ['bad name', '../x', 7, null, 'x'.repeat(101), 'af_heart', 'af_heart']
    const { doFetch } = answering(voices({ voices: [...odd, ...many] }))
    expect(await listSpeechVoices(BASE, null, doFetch)).toEqual(['af_heart', ...many.slice(0, 49)])
  })

  it('answers null for no list, an empty one, a failure or a refused address', async () => {
    for (const answer of [
      voices({ voices: [] }),
      voices({ voices: 'af_heart' }),
      voices(['af_heart']),
      voices({ voices: ['bad name'] }),
      () => new Response('not json'),
      () => Response.json({ voices: ['af_heart'] }, { status: 404 }),
      () => {
        throw new BlockedAddress('address')
      },
      () => {
        throw new TypeError('fetch failed')
      },
    ])
      expect(await listSpeechVoices(BASE, null, answering(answer).doFetch)).toBeNull()
  })
})
