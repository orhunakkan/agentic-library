import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { fetchEpub, resetGutenberg, searchBooks } from '~/server/gutenberg/client'
import { gutenbergStub, STUB_BOOKS, STUB_EPUB, STUB_QUERIES } from '../../../stubs/gutenberg-stub'

const BASE = getConfig().gutenbergBase as string

interface Sent {
  url: string
  accept: string | null
  userAgent: string | null
}
const sent: Sent[] = []

/** Sends Folio's requests for Gutenberg's base to the stub, and anything else nowhere. */
const stubFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const headers = new Headers(init?.headers)
  sent.push({ url, accept: headers.get('accept'), userAgent: headers.get('user-agent') })
  if (!url.startsWith(BASE)) return Promise.reject(new TypeError(`no stub for ${url}`))
  return gutenbergStub(new Request(`http://stub${url.slice(BASE.length)}`, init))
}) as typeof fetch
const options = { fetch: stubFetch }

beforeEach(() => {
  resetGutenberg()
  sent.length = 0
})
afterEach(() => {
  vi.useRealTimers()
})

describe('searchBooks', () => {
  it('asks Gutenberg’s OPDS search for the first 25 results and reads its books', async () => {
    const found = await searchBooks(STUB_QUERIES.found, 1, options)
    expect(found.ok && found.value.books[0]).toEqual({ id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' })
    expect(found.ok && found.value.next).toBe(true)
    expect(sent).toEqual([
      {
        url: `${BASE}/ebooks/search.opds/?query=austen&start_index=1`,
        accept: 'application/atom+xml',
        userAgent: `Folio (+${getConfig().appOrigin})`,
      },
    ])
  })

  it('keeps an answer for an hour, by query and page', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await searchBooks(STUB_QUERIES.found, 1, options)
    const again = await searchBooks(STUB_QUERIES.found, 1, options)
    expect(again.ok && again.value.books).toHaveLength(10)
    expect(sent).toHaveLength(1)
    vi.setSystemTime(Date.now() + 60 * 60_000 + 1)
    await searchBooks(STUB_QUERIES.found, 1, options)
    expect(sent).toHaveLength(2)
  })

  it('asks for a later page from its first result, and encodes the query', async () => {
    const second = await searchBooks(STUB_QUERIES.found, 2, options)
    expect(second.ok && second.value).toEqual({
      books: [
        { id: 1212, title: 'Love and Freindship [sic]', author: 'Jane Austen' },
        { id: 21839, title: 'Sense and Sensibility', author: 'Jane Austen' },
        { id: 17797, title: 'Memoir of Jane Austen', author: 'James Edward Austen-Leigh' },
      ],
      next: false,
    })
    resetGutenberg()
    await searchBooks('war & peace?', 20, options)
    expect(sent.map((s) => s.url)).toEqual([
      `${BASE}/ebooks/search.opds/?query=austen&start_index=26`,
      `${BASE}/ebooks/search.opds/?query=war+%26+peace%3F&start_index=476`,
    ])
  })

  it('finds nothing in an empty answer', async () => {
    expect(await searchBooks('xqzzyv', 1, options)).toEqual({ ok: true, value: { books: [], next: false } })
  })

  it('answers Gutenberg’s failures as problems, and keeps none of them', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const cases: [string, string][] = [
      [STUB_QUERIES.busy, 'busy'],
      [STUB_QUERIES.error, 'unavailable'],
      [STUB_QUERIES.away, 'unavailable'],
      [STUB_QUERIES.page, 'unavailable'],
    ]
    for (const [query, problem] of cases) {
      resetGutenberg()
      expect(await searchBooks(query, 1, options), query).toEqual({ ok: false, problem })
      vi.setSystemTime(Date.now() + 1000)
      await searchBooks(query, 1, options)
    }
    expect(sent.filter((s) => s.url.startsWith(BASE))).toHaveLength(8)
  })

  it('gives up on an answer after 8 s', async () => {
    vi.useFakeTimers()
    const pending = searchBooks(STUB_QUERIES.slow, 1, options)
    await vi.advanceTimersByTimeAsync(8000)
    expect(await pending).toEqual({ ok: false, problem: 'unavailable' })
  })
})

describe('fetchEpub', () => {
  it('downloads the EPUB 3 with pictures, following Gutenberg’s redirect on its own host', async () => {
    const epub = await fetchEpub(1342, options)
    expect(epub).toEqual({ ok: true, value: new Uint8Array(STUB_EPUB) })
    expect(sent.map((s) => [s.url, s.accept])).toEqual([
      [`${BASE}/ebooks/1342.epub3.images`, 'application/epub+zip'],
      [`${BASE}/cache/epub/1342/pg1342-images-3.epub`, 'application/epub+zip'],
    ])
  })

  it('refuses a redirect to another host, and more than 3 redirects', async () => {
    expect(await fetchEpub(STUB_BOOKS.away, options)).toEqual({ ok: false, problem: 'unavailable' })
    expect(sent).toHaveLength(1)
    resetGutenberg()
    expect(await fetchEpub(STUB_BOOKS.loop, options)).toEqual({ ok: false, problem: 'unavailable' })
    expect(sent).toHaveLength(5)
  })

  it('refuses a file over 50 MB, and one that isn’t a ZIP', async () => {
    expect(await fetchEpub(STUB_BOOKS.huge, options)).toEqual({ ok: false, problem: 'too-large' })
    resetGutenberg()
    expect(await fetchEpub(STUB_BOOKS.notZip, options)).toEqual({ ok: false, problem: 'unavailable' })
  })

  it('says a missing book is not found, and a busy Gutenberg is busy', async () => {
    expect(await fetchEpub(STUB_BOOKS.missing, options)).toEqual({ ok: false, problem: 'not-found' })
    resetGutenberg()
    expect(await fetchEpub(STUB_BOOKS.busy, options)).toEqual({ ok: false, problem: 'busy' })
  })
})

describe('spacing', () => {
  it('starts requests at least a second apart across searches and downloads, and answers busy past a 5 s queue', async () => {
    vi.useFakeTimers()
    const started: number[] = []
    const timed = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/cache/')) started.push(Date.now())
      return stubFetch(input, init)
    }) as typeof fetch
    const calls = [
      ...Array.from({ length: 3 }, (_, i) => searchBooks(`book ${i}`, 1, { fetch: timed })),
      ...Array.from({ length: 4 }, (_, i) => fetchEpub(100 + i, { fetch: timed })),
    ]
    await vi.advanceTimersByTimeAsync(7000)
    const results = await Promise.all(calls)
    expect(started.slice(1).map((t, i) => t - (started[i] as number))).toEqual([1000, 1000, 1000, 1000, 1000])
    expect(results.slice(0, 6).every((r) => r.ok)).toBe(true)
    expect(results[6]).toEqual({ ok: false, problem: 'busy' })
  })
})
