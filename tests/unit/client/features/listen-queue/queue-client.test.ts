import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeQueue } from '~/client/features/listen-queue/queue-client'
import type { QueueItem } from '~/shared/listen-queue/contract'

const EMMA: QueueItem = { book: 'emma', title: 'Emma', author: 'Jane Austen', kind: 'book', href: '/library/a/emma' }

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe('changeQueue', () => {
  it('posts the change and answers the queue as it now is', async () => {
    const fetch = answer(200, { items: [EMMA] })
    expect(await changeQueue({ intent: 'add', books: ['emma'], at: 'end' })).toEqual({ ok: true, value: [EMMA] })
    expect(fetch).toHaveBeenCalledWith('/account/listen-queue', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ intent: 'add', books: ['emma'], at: 'end' }),
    })
  })

  it('keeps only the fields it knows of each item', async () => {
    answer(200, { items: [{ ...EMMA, extra: 'x' }] })
    expect(await changeQueue({ intent: 'clear' })).toEqual({ ok: true, value: [EMMA] })
  })

  it('reads an answer it can’t trust as failed', async () => {
    for (const body of [{}, { items: 'none' }, { items: [{ ...EMMA, kind: 'podcast' }] }, { items: [{ book: 'x' }] }]) {
      answer(200, body)
      expect(await changeQueue({ intent: 'clear' })).toEqual({ ok: false, problem: 'failed' })
    }
  })

  it('maps each refusal, and a request that never arrived, to its problem', async () => {
    const problems: string[] = []
    for (const [status, error] of [
      [401, 'signed_out'],
      [404, 'not_found'],
      [400, 'invalid'],
      [409, 'full'],
      [500, 'failed'],
      [503, 'busy'],
    ] as const) {
      answer(status, { error })
      const result = await changeQueue({ intent: 'clear' })
      problems.push(result.ok ? 'ok' : result.problem)
    }
    expect(problems).toEqual(['signed_out', 'not_found', 'invalid', 'full', 'failed', 'failed'])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await changeQueue({ intent: 'clear' })).toEqual({ ok: false, problem: 'offline' })
  })
})
