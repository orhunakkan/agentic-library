import { describe, expect, it, vi } from 'vitest'
import { buildCurrentXray, buildXray, deleteXray, loadXray, xrayMentions } from '~/client/features/xray/xray-client'
import type { XrayState } from '~/shared/xray/contract'

const position = { chapter: 'chapter-3', page: 2 }
const STATE: XrayState = {
  entries: [
    {
      name: 'Mr. Darcy',
      kind: 'person',
      aliases: ['Darcy'],
      firstChapter: 0,
      notes: [{ chapter: 0, chapterTitle: 'Chapter 1', note: 'Proud.' }],
    },
  ],
  built: [0],
  missing: [1],
  chapter: 2,
  estimate: {
    chapters: 1,
    tokens: 1200,
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    modelName: 'Claude Haiku 5.5',
  },
  current: { tokens: 300, builtTo: null, upToDate: false, builtWhole: false },
  canBuild: true,
  stopped: null,
}
const MENTION = { href: '/read/pride/chapter-1', label: 'Ch. 1, p. 1', snippet: [{ text: 'Darcy', hit: true }] }

function answer(status: number, body: unknown) {
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('the X-Ray calls', () => {
  it('post the action and the reader’s page to the book’s X-Ray, and read the state', async () => {
    const fetch = answer(200, STATE)
    expect(await loadXray('pride', position)).toEqual({ ok: true, value: STATE })
    expect(fetch.mock.calls[0]?.[0]).toBe('/account/xray/pride')
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ position, action: 'view' }),
    })
    await buildXray('pride', position)
    expect(fetch.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ position, action: 'build' }))
    await deleteXray('pride', position)
    expect(fetch.mock.calls[2]?.[1]?.body).toBe(JSON.stringify({ position, action: 'delete' }))
    await buildCurrentXray('pride', position)
    expect(fetch.mock.calls[3]?.[1]?.body).toBe(JSON.stringify({ position, action: 'build', scope: 'current' }))
  })

  it('pass the signal on, so Stop can abort a build', async () => {
    const fetch = answer(200, STATE)
    const stop = new AbortController()
    await buildXray('pride', position, stop.signal)
    expect(fetch.mock.calls[0]?.[1]?.signal).toBe(stop.signal)
  })

  it('read an entry’s mentions', async () => {
    const fetch = answer(200, { mentions: [MENTION] })
    expect(await xrayMentions('pride', position, 'Mr. Darcy')).toEqual({ ok: true, value: [MENTION] })
    expect(fetch.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ position, action: 'mentions', name: 'Mr. Darcy' }))
  })

  it.each([
    ['a state without its lists', { ...STATE, built: 'all' }],
    ['entries of the wrong shape', { ...STATE, entries: [{ name: 'Darcy' }] }],
    ['no estimate', { ...STATE, estimate: null }],
    ['no current chapter', { ...STATE, current: { tokens: 3 } }],
    ['not JSON', 'Bad gateway'],
  ])('answer failed for %s', async (_, body) => {
    answer(200, body)
    expect(await loadXray('pride', position)).toEqual({ ok: false, problem: 'failed' })
  })

  it('answer failed for mentions of the wrong shape', async () => {
    answer(200, { mentions: [{ href: 7 }] })
    expect(await xrayMentions('pride', position, 'Darcy')).toEqual({ ok: false, problem: 'failed' })
  })

  it.each([
    [401, 'signed_out'],
    [404, 'not_found'],
    [409, 'no_key'],
    [413, 'too_long'],
    [400, 'invalid'],
  ])('map a %i refusal to its code', async (status, error) => {
    answer(status, { error })
    expect(await loadXray('pride', position)).toEqual({ ok: false, problem: error })
  })

  it('answer failed for a code it doesn’t know, offline for no connection, and stopped when aborted', async () => {
    answer(502, { error: 'gateway' })
    expect(await loadXray('pride', position)).toEqual({ ok: false, problem: 'failed' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    )
    expect(await loadXray('pride', position)).toEqual({ ok: false, problem: 'offline' })
    const stop = new AbortController()
    stop.abort()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new DOMException('aborted', 'AbortError'))),
    )
    expect(await buildXray('pride', position, stop.signal)).toEqual({ ok: false, problem: 'stopped' })
  })
})
