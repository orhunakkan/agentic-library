import { describe, expect, it, vi } from 'vitest'
import { readAgain, readStatusAnswer, setStatus } from '~/client/features/reading-status/status-client'
import type { StatusView } from '~/shared/reading-status/status'

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const sentOf = (fetch: ReturnType<typeof answer>) => {
  const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
  return [path, init.method, JSON.parse(String(init.body))]
}

const FINISHED: StatusView = { status: 'finished', reads: 2, finishedAt: '2026-12-03T10:00:00.000Z', stopped: null }
const STOPPED: StatusView = {
  status: 'did_not_finish',
  reads: 0,
  finishedAt: null,
  stopped: { label: 'Ch. 3 · p. 2', href: '/read/emma/chapter-3/2' },
}

describe('setStatus', () => {
  it('posts the book and its status, and answers the status afterwards', async () => {
    const fetch = answer(200, FINISHED)
    expect(await setStatus('emma', 'finished')).toEqual({ ok: true, value: FINISHED })
    expect(sentOf(fetch)).toEqual(['/account/reading-status', 'POST', { book: 'emma', status: 'finished' }])
  })

  it('posts null to take the status off', async () => {
    const fetch = answer(200, { status: null, reads: 0, finishedAt: null, stopped: null })
    expect(await setStatus('emma', null)).toEqual({
      ok: true,
      value: { status: null, reads: 0, finishedAt: null, stopped: null },
    })
    expect(sentOf(fetch)[2]).toEqual({ book: 'emma', status: null })
  })

  it('is offline when the request never reaches the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await setStatus('emma', 'reading')).toEqual({ ok: false, problem: 'offline' })
    expect(await readAgain('emma')).toEqual({ ok: false, problem: 'offline' })
  })
})

describe('readAgain', () => {
  it('posts the intent to read the book again', async () => {
    const fetch = answer(200, { ...FINISHED, status: 'reading' })
    expect(await readAgain('emma')).toEqual({ ok: true, value: { ...FINISHED, status: 'reading' } })
    expect(sentOf(fetch)).toEqual(['/account/reading-status', 'POST', { book: 'emma', intent: 'read_again' }])
  })
})

describe('readStatusAnswer', () => {
  const read = (status: number, body: unknown) =>
    readStatusAnswer(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))

  it('reads a status with the place the reader stopped at', async () => {
    expect(await read(200, STOPPED)).toEqual({ ok: true, value: STOPPED })
  })

  it('names the problems it knows, and fails for anything else', async () => {
    expect(await read(401, { error: 'signed_out' })).toEqual({ ok: false, problem: 'signed_out' })
    expect(await read(404, { error: 'not_found' })).toEqual({ ok: false, problem: 'not_found' })
    expect(await read(400, { error: 'invalid' })).toEqual({ ok: false, problem: 'invalid' })
    expect(await read(500, { error: 'failed' })).toEqual({ ok: false, problem: 'failed' })
    expect(await read(403, 'Forbidden')).toEqual({ ok: false, problem: 'failed' })
  })

  it('fails on a success whose status is missing or malformed', async () => {
    for (const body of [
      {},
      { ...FINISHED, status: 'done' },
      { ...FINISHED, reads: -1 },
      { ...FINISHED, reads: '2' },
      { ...FINISHED, finishedAt: 7 },
      { ...STOPPED, stopped: { label: 'Ch. 3' } },
      { ...STOPPED, stopped: 'Ch. 3' },
      'not json',
    ]) {
      expect(await read(200, body)).toEqual({ ok: false, problem: 'failed' })
    }
  })
})
