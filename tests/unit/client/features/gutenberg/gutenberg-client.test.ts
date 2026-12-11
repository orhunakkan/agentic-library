import { describe, expect, it, vi } from 'vitest'
import {
  fetchGutenbergFile,
  type GutenbergProblem,
  gutenbergProblemText as problemMessage,
  searchGutenberg,
} from '~/client/features/gutenberg/gutenberg-client'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const gutenbergProblemText = (problem: GutenbergProblem, now?: number) => english._(problemMessage(problem, now))

const BOOKS = [{ id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' }]

function answer(status: number, body: string | Uint8Array<ArrayBuffer> | object, headers: Record<string, string> = {}) {
  const make = () =>
    typeof body === 'string' || body instanceof Uint8Array
      ? new Response(body, { status, headers })
      : Response.json(body, { status, headers })
  const fetch = vi.fn(async () => make())
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('searchGutenberg', () => {
  it('posts the query and page, and reads back the books', async () => {
    const fetch = answer(200, { books: BOOKS, next: true })
    expect(await searchGutenberg('austen', 2)).toEqual({ ok: true, value: { books: BOOKS, next: true } })
    expect(fetch).toHaveBeenCalledWith('/account/books/gutenberg/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'austen', page: 2 }),
    })
  })

  it('reads each refusal as its problem, with when to try again', async () => {
    answer(429, { error: 'limited', retryAt: '2026-12-08T15:00:00.000Z' })
    expect(await searchGutenberg('austen', 1)).toEqual({
      ok: false,
      problem: { code: 'limited', retryAt: '2026-12-08T15:00:00.000Z' },
    })
    for (const code of ['busy', 'unavailable', 'invalid', 'signed_out', 'not_found'] as const) {
      answer(400, { error: code })
      expect(await searchGutenberg('austen', 1), code).toEqual({ ok: false, problem: { code } })
    }
  })

  it('says offline when the request never arrived, and failed for an answer it doesn’t know', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await searchGutenberg('austen', 1)).toEqual({ ok: false, problem: { code: 'offline' } })
    answer(502, 'Bad gateway')
    expect(await searchGutenberg('austen', 1)).toEqual({ ok: false, problem: { code: 'failed' } })
    answer(429, { error: 'limited' })
    expect(await searchGutenberg('austen', 1)).toEqual({ ok: false, problem: { code: 'failed' } })
    answer(418, { error: 'teapot' })
    expect(await searchGutenberg('austen', 1)).toEqual({ ok: false, problem: { code: 'failed' } })
    answer(200, { books: 'none' })
    expect(await searchGutenberg('austen', 1)).toEqual({ ok: false, problem: { code: 'failed' } })
    for (const book of [
      { id: '1342', title: 'A', author: null },
      { id: 1, title: 2, author: null },
      { id: 1, title: 'A' },
    ]) {
      answer(200, { books: [book], next: false })
      expect(await searchGutenberg('austen', 1), JSON.stringify(book)).toEqual({
        ok: false,
        problem: { code: 'failed' },
      })
    }
    answer(200, {
      books: [
        { id: 1, title: 'A', author: 'B' },
        { id: 2, title: 'C', author: 7 },
      ],
      next: false,
    })
    expect(await searchGutenberg('austen', 1)).toEqual({ ok: false, problem: { code: 'failed' } })
  })
})

describe('fetchGutenbergFile', () => {
  it('posts the book’s number and wraps the EPUB it gets in a file named for the book', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])
    const fetch = answer(200, bytes, { 'content-type': 'application/epub+zip' })
    const file = await fetchGutenbergFile(1342)
    expect(file).toBeInstanceOf(File)
    if (!(file instanceof File)) return
    expect([file.name, file.type]).toEqual(['pg1342.epub', 'application/epub+zip'])
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes)
    expect(fetch).toHaveBeenCalledWith('/account/books/gutenberg/file', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 1342 }),
    })
  })

  it('reads a refusal as its problem, and anything that isn’t an EPUB as failed', async () => {
    answer(413, { error: 'too_large' })
    expect(await fetchGutenbergFile(3)).toEqual({ code: 'too_large' })
    answer(200, '<html>login</html>', { 'content-type': 'text/html' })
    expect(await fetchGutenbergFile(3)).toEqual({ code: 'failed' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await fetchGutenbergFile(3)).toEqual({ code: 'offline' })
  })

  it('says offline when the download breaks off', async () => {
    const broken = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network'))
        },
      }),
      { headers: { 'content-type': 'application/epub+zip' } },
    )
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(broken))
    expect(await fetchGutenbergFile(3)).toEqual({ code: 'offline' })
  })
})

describe('gutenbergProblemText', () => {
  it('says what went wrong in words, and when a limited reader can try again', () => {
    const now = Date.parse('2026-12-08T14:00:00.000Z')
    expect(gutenbergProblemText({ code: 'limited', retryAt: '2026-12-08T14:12:30.000Z' }, now)).toBe(
      'You’ve searched or fetched many free books this hour. Try again in 13 minutes.',
    )
    expect(gutenbergProblemText({ code: 'limited', retryAt: '2026-12-08T14:00:20.000Z' }, now)).toBe(
      'You’ve searched or fetched many free books this hour. Try again in 1 minute.',
    )
    expect(gutenbergProblemText({ code: 'busy' })).toBe('Project Gutenberg is busy. Try again in a minute.')
    expect(gutenbergProblemText({ code: 'unavailable' })).toBe(
      'Project Gutenberg can’t be reached just now. Try again later.',
    )
    expect(gutenbergProblemText({ code: 'not_found' })).toBe('Project Gutenberg doesn’t have that book any more.')
    expect(gutenbergProblemText({ code: 'too_large' })).toBe('That book’s file is larger than 50 MB.')
    expect(gutenbergProblemText({ code: 'invalid' })).toBe('Search for 2 to 200 characters.')
    expect(gutenbergProblemText({ code: 'signed_out' })).toBe('You’re signed out. Sign in again to search.')
    expect(gutenbergProblemText({ code: 'offline' })).toBe('You’re offline. Check your connection and try again.')
    expect(gutenbergProblemText({ code: 'failed' })).toBe('Something went wrong. Try again in a few minutes.')
  })
})

describe('the free-book problems in the pseudo-locale', () => {
  it('leave no English, but for Project Gutenberg’s name', () => {
    const pseudo = testI18n('en-XA')
    const codes = [
      'busy',
      'unavailable',
      'not_found',
      'too_large',
      'invalid',
      'signed_out',
      'offline',
      'failed',
    ] as const
    const texts = [
      ...codes.map((code) => pseudo._(problemMessage({ code }))),
      pseudo._(problemMessage({ code: 'limited', retryAt: new Date(Date.now() + 60_000).toISOString() })),
    ]
    expect(untranslatedWords(texts, ['Project', 'Gutenberg'])).toEqual([])
  })
})
