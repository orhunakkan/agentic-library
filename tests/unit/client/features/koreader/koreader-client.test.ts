import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendLink } from '~/client/features/koreader/koreader-client'

const BOOK = '6f1c0000-0000-4000-8000-000000000001'
const body = { partialMd5: 'a'.repeat(32), nameMd5: 'b'.repeat(32), format: 'pdf' as const, pdfPages: 3 }

function answer(status: number, reply: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(reply), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sendLink', () => {
  it('posts the link and answers when it was linked', async () => {
    const fetch = answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    expect(await sendLink(BOOK, body)).toEqual({ ok: true, at: '2026-12-08T10:00:00.000Z' })
    expect(fetch).toHaveBeenCalledWith(`/account/books/${BOOK}/koreader`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  })

  it('answers not linked for a refusal, an answer it can’t read, or no answer', async () => {
    answer(404, { error: 'not_found' })
    expect(await sendLink(BOOK, body)).toEqual({ ok: false })
    answer(200, { linked: true })
    expect(await sendLink(BOOK, body)).toEqual({ ok: false })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    )
    expect(await sendLink(BOOK, body)).toEqual({ ok: false })
  })
})
