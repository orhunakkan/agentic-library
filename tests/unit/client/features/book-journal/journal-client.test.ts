import { afterEach, describe, expect, it, vi } from 'vitest'
import { addJournalEntry, changeJournalEntry } from '~/client/features/book-journal/journal-client'

const ENTRY = {
  id: 'e1',
  book: 'the-prophet',
  day: '2026-12-07',
  text: 'An answer',
  source: 'ask',
  question: 'Who speaks?',
  createdAt: '2026-12-07T12:00:00.000Z',
  updatedAt: '2026-12-07T12:00:00.000Z',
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

describe('addJournalEntry', () => {
  it('posts the entry and reads back the one made', async () => {
    const fetch = answer(201, { entry: ENTRY })
    const request = { book: 'the-prophet', text: 'An answer', source: 'ask', question: 'Who speaks?' } as const
    expect(await addJournalEntry(request)).toEqual({ ok: true, value: ENTRY })
    expect(sent(fetch)).toEqual(['/account/journal/entries', 'POST', request])
  })

  it('reads each refusal as its problem', async () => {
    const cases: [number, unknown, string][] = [
      [409, { error: 'quota', scope: 'book', max: 1000 }, 'quota-book'],
      [409, { error: 'quota', scope: 'user', max: 10000 }, 'quota-user'],
      [401, { error: 'signed_out' }, 'signed_out'],
      [404, { error: 'not_found' }, 'not_found'],
      [400, { error: 'invalid' }, 'invalid'],
      [500, { error: 'failed' }, 'failed'],
      [201, { nothing: true }, 'failed'],
      [201, { entry: {} }, 'failed'],
      [201, { entry: { ...ENTRY, day: 20261207 } }, 'failed'],
    ]
    for (const [status, body, problem] of cases) {
      answer(status, body)
      expect(await addJournalEntry({ book: 'the-prophet', text: 'Hi' })).toEqual({ ok: false, problem })
    }
  })

  it('calls a request that never arrived failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await addJournalEntry({ book: 'the-prophet', text: 'Hi' })).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('changeJournalEntry', () => {
  it('posts a change to the entry’s own path and reads back the entry', async () => {
    const fetch = answer(200, { entry: ENTRY })
    expect(await changeJournalEntry('e 1', { text: 'New' })).toEqual({ ok: true, value: ENTRY })
    expect(sent(fetch)).toEqual(['/account/journal/entries/e%201', 'POST', { text: 'New' }])
  })

  it('reads a delete as deleted, and a refusal as its problem', async () => {
    answer(200, { deleted: true })
    expect(await changeJournalEntry('e1', { delete: true })).toEqual({ ok: true, value: 'deleted' })
    answer(404, { error: 'not_found' })
    expect(await changeJournalEntry('e1', { delete: true })).toEqual({ ok: false, problem: 'not_found' })
  })
})
