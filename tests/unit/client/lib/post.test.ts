import { describe, expect, it, vi } from 'vitest'
import { post, postChange, readAnswer } from '~/client/lib/post'

const reply = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const pick = (b: Record<string, unknown>) => (b.highlight ? b.highlight : undefined)

describe('post', () => {
  it('sends the body as JSON to the path', async () => {
    const fetch = vi.fn(async () => reply(200, {}))
    vi.stubGlobal('fetch', fetch)
    await post('/account/highlights/new', { a: 1 })
    expect(fetch).toHaveBeenCalledWith('/account/highlights/new', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    })
  })
})

describe('readAnswer', () => {
  it('gives the value of a successful answer', async () => {
    expect(await readAnswer(reply(201, { highlight: { id: 'a' } }), pick)).toEqual({ ok: true, value: { id: 'a' } })
  })

  it('maps each refusal to its problem', async () => {
    expect(await readAnswer(reply(409, { error: 'quota', scope: 'book', max: 1000 }), pick)).toEqual({
      ok: false,
      problem: 'quota-book',
    })
    expect(await readAnswer(reply(409, { error: 'quota', scope: 'user', max: 10000 }), pick)).toEqual({
      ok: false,
      problem: 'quota-user',
    })
    for (const code of ['stale', 'signed_out', 'not_found', 'invalid'] as const) {
      expect(await readAnswer(reply(400, { error: code }), pick)).toEqual({ ok: false, problem: code })
    }
  })

  it('treats anything else as a failure: other codes, a 403 page, a body without the value', async () => {
    expect(await readAnswer(reply(400, { error: 'other' }), pick)).toEqual({ ok: false, problem: 'failed' })
    expect(await readAnswer(reply(500, { error: 'failed' }), pick)).toEqual({ ok: false, problem: 'failed' })
    expect(await readAnswer(reply(403, 'Forbidden'), pick)).toEqual({ ok: false, problem: 'failed' })
    expect(await readAnswer(reply(200, {}), pick)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('postChange', () => {
  it('posts the body as JSON and gives what pick finds, which also gets the status', async () => {
    const fetch = vi.fn(async () => reply(201, { highlight: { id: 'a' } }))
    vi.stubGlobal('fetch', fetch)
    const created = (b: Record<string, unknown>, status: number) => (b.highlight ? status === 201 : undefined)
    expect(await postChange('/account/bookmarks/new', { a: 1 }, created)).toEqual({ ok: true, value: true })
    expect(fetch).toHaveBeenCalledWith('/account/bookmarks/new', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    })
  })

  it('maps refusals as readAnswer does, except that stale is a failure', async () => {
    vi.stubGlobal('fetch', async () => reply(409, { error: 'quota', scope: 'user', max: 10000 }))
    expect(await postChange('/account/bookmarks/new', {}, pick)).toEqual({ ok: false, problem: 'quota-user' })
    vi.stubGlobal('fetch', async () => reply(409, { error: 'stale' }))
    expect(await postChange('/account/bookmarks/new', {}, pick)).toEqual({ ok: false, problem: 'failed' })
  })

  it('is a failure when the request never arrives', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await postChange('/account/bookmarks/new', {}, pick)).toEqual({ ok: false, problem: 'failed' })
  })
})
