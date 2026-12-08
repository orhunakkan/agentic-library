import { afterEach, describe, expect, it, vi } from 'vitest'
import { reviewHighlight } from '~/client/features/daily-review/review-client'

const ID = '6f1c0000-0000-4000-8000-000000000001'

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('reviewHighlight', () => {
  it('posts the action to the highlight’s review and reads back that it is done', async () => {
    const fetch = answer(200, { done: true })
    expect(await reviewHighlight(ID, 'less')).toEqual({ ok: true, value: true })
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect([path, init.method, JSON.parse(String(init.body))]).toEqual([
      `/account/review/${ID}`,
      'POST',
      { action: 'less' },
    ])
  })

  it('reads a refusal as its problem, and an answer without done as failed', async () => {
    answer(404, { error: 'not_found' })
    expect(await reviewHighlight(ID, 'keep')).toEqual({ ok: false, problem: 'not_found' })
    answer(401, { error: 'signed_out' })
    expect(await reviewHighlight(ID, 'keep')).toEqual({ ok: false, problem: 'signed_out' })
    answer(200, { done: 'yes' })
    expect(await reviewHighlight(ID, 'keep')).toEqual({ ok: false, problem: 'failed' })
  })

  it('is failed when the request never arrives', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline')
      }),
    )
    expect(await reviewHighlight(ID, 'retire')).toEqual({ ok: false, problem: 'failed' })
  })
})
