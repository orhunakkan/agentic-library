import { afterEach, describe, expect, it, vi } from 'vitest'
import { threadsApi } from '~/client/features/ask/threads-client'
import type { Thread } from '~/shared/ask/thread'

const ID = '0b7f4c1e-5d3a-4f1b-9c2d-8e6a7b5c4d3e'
const AT = '2026-12-08T10:00:00.000Z'
const THREAD: Thread = {
  v: 1,
  wholeBook: false,
  turns: [
    { role: 'user', text: 'Who speaks?', citations: [], at: 1 },
    { role: 'assistant', text: 'Almustafa.', citations: [], at: 2 },
  ],
}

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const sent = (fetch: ReturnType<typeof answer>) => {
  const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
  return [path, init.method, JSON.parse(String(init.body))]
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the threads client', () => {
  it('lists a book’s conversations', async () => {
    const list = { keep: true, threads: [{ id: ID, title: 'Who speaks?', turns: 2, updatedAt: AT }] }
    const fetch = answer(200, list)
    expect(await threadsApi.list('the-prophet')).toEqual({ ok: true, value: list })
    expect(sent(fetch)).toEqual(['/account/ask-threads/the-prophet', 'POST', { action: 'list' }])
  })

  it('opens one, reading its thread through the thread parser', async () => {
    const fetch = answer(200, { id: ID, thread: { ...THREAD, extra: 'dropped' }, updatedAt: AT })
    expect(await threadsApi.open('the-prophet', ID)).toEqual({
      ok: true,
      value: { id: ID, thread: THREAD, updatedAt: AT },
    })
    expect(sent(fetch)).toEqual(['/account/ask-threads/the-prophet', 'POST', { action: 'open', id: ID }])
  })

  it('saves one, deletes one, and deletes a book’s', async () => {
    let fetch = answer(200, { updatedAt: AT })
    expect(await threadsApi.save('the-prophet', ID, THREAD)).toEqual({ ok: true, value: { updatedAt: AT } })
    expect(sent(fetch)).toEqual([
      '/account/ask-threads/the-prophet',
      'POST',
      { action: 'save', id: ID, thread: THREAD },
    ])
    fetch = answer(200, { deleted: 1 })
    expect(await threadsApi.remove('the-prophet', ID)).toEqual({ ok: true, value: { deleted: 1 } })
    expect(sent(fetch)).toEqual(['/account/ask-threads/the-prophet', 'POST', { action: 'delete', id: ID }])
    fetch = answer(200, { deleted: 3 })
    expect(await threadsApi.removeBook('the-prophet')).toEqual({ ok: true, value: { deleted: 3 } })
    expect(sent(fetch)).toEqual(['/account/ask-threads/the-prophet', 'POST', { action: 'delete_book' }])
  })

  it('sets keeping on or off, and deletes what was kept when asked', async () => {
    let fetch = answer(200, { keep: true, deleted: 0 })
    expect(await threadsApi.setKeep(true)).toEqual({ ok: true, value: { keep: true, deleted: 0 } })
    expect(sent(fetch)).toEqual(['/account/ask-history', 'POST', { keep: true }])
    fetch = answer(200, { keep: false, deleted: 4 })
    expect(await threadsApi.setKeep(false, true)).toEqual({ ok: true, value: { keep: false, deleted: 4 } })
    expect(sent(fetch)).toEqual(['/account/ask-history', 'POST', { keep: false, deleteKept: true }])
  })

  it('reads each refusal as its code, and anything else as failed', async () => {
    const cases: [number, unknown, string][] = [
      [409, { error: 'off' }, 'off'],
      [409, { error: 'taken' }, 'taken'],
      [404, { error: 'not_found' }, 'not_found'],
      [401, { error: 'signed_out' }, 'signed_out'],
      [400, { error: 'invalid' }, 'invalid'],
      [500, { error: 'failed' }, 'failed'],
      [500, { error: 'mystery' }, 'failed'],
    ]
    for (const [status, body, problem] of cases) {
      answer(status, body)
      expect(await threadsApi.save('the-prophet', ID, THREAD), JSON.stringify(body)).toEqual({ ok: false, problem })
    }
  })

  it('checks every answer’s shape, as it is unknown until then', async () => {
    const cases: [() => Promise<unknown>, unknown][] = [
      [() => threadsApi.list('b'), { keep: 'yes', threads: [] }],
      [() => threadsApi.list('b'), { keep: true, threads: [{ id: ID, title: 'x', turns: '2', updatedAt: AT }] }],
      [() => threadsApi.list('b'), { keep: true }],
      [() => threadsApi.open('b', ID), { id: ID, thread: { v: 2 }, updatedAt: AT }],
      [() => threadsApi.open('b', ID), { id: 5, thread: THREAD, updatedAt: AT }],
      [() => threadsApi.save('b', ID, THREAD), { updatedAt: 5 }],
      [() => threadsApi.remove('b', ID), { deleted: 'one' }],
      [() => threadsApi.setKeep(true), { keep: true }],
      [() => threadsApi.setKeep(true), null],
    ]
    for (const [call, body] of cases) {
      answer(200, body)
      expect(await call(), JSON.stringify(body)).toEqual({ ok: false, problem: 'failed' })
    }
  })

  it('answers failed when the request never arrives', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline')
      }),
    )
    expect(await threadsApi.list('the-prophet')).toEqual({ ok: false, problem: 'failed' })
    expect(await threadsApi.setKeep(true)).toEqual({ ok: false, problem: 'failed' })
  })
})
