import { afterAll, afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { it } from '../../../support/server/db-test'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { type Config, getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleGutenbergFile, handleGutenbergSearch } from '~/server/gutenberg/actions'
import { resetGutenberg } from '~/server/gutenberg/client'
import { DOWNLOADS_IN_FLIGHT, enterDownload, resetGutenbergPacing, takeGutenberg } from '~/server/gutenberg/pacing'
import { GUTENBERG_FILE_LIMIT, GUTENBERG_SEARCH_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { gutenbergStub, STUB_BOOKS, STUB_EPUB, STUB_QUERIES } from '../../../stubs/gutenberg-stub'
import { testUser } from '../../../support/server/users'

const config = getConfig() as { -readonly [K in keyof Config]: Config[K] }
const BASE = config.gutenbergBase as string
const origin = config.appOrigin
const cookieName = config.cookieSecure ? '__Host-session' : 'session'

const stubFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  return gutenbergStub(new Request(`http://stub${url.slice(BASE.length)}`, init))
}) as typeof fetch
const options = { fetch: stubFetch }

beforeEach(() => {
  resetGutenberg()
  resetGutenbergPacing()
})
afterEach(() => {
  config.gutenbergBase = BASE
  vi.useRealTimers()
})
afterAll(async () => {
  await closeDb()
})

let users = 0
async function signedIn() {
  const user = await testUser(getDb(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}/account/books/gutenberg/${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const search = (cookie: string | null, body: unknown, fetchWith = options) =>
  handleGutenbergSearch(post('search', cookie, body), fetchWith)
const file = (cookie: string | null, body: unknown, fetchWith = options) =>
  handleGutenbergFile(post('file', cookie, body), fetchWith)

const answer = async (response: Response) => [response.status, await response.json()]

describe('POST /account/books/gutenberg/search', () => {
  it('answers a page of Gutenberg’s books, and whether there is another', async () => {
    const { cookie } = await signedIn()
    const response = await search(cookie, { query: STUB_QUERIES.found })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const [status, body] = await answer(response)
    expect(status).toBe(200)
    expect(body.books).toHaveLength(10)
    expect(body.books[0]).toEqual({ id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' })
    expect(body.next).toBe(true)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 1000)
    expect(await answer(await search(cookie, { query: STUB_QUERIES.found, page: 2 }))).toEqual([
      200,
      {
        books: [
          { id: 1212, title: 'Love and Freindship [sic]', author: 'Jane Austen' },
          { id: 21839, title: 'Sense and Sensibility', author: 'Jane Austen' },
          { id: 17797, title: 'Memoir of Jane Austen', author: 'James Edward Austen-Leigh' },
        ],
        next: false,
      },
    ])
  })

  it('refuses a bad body as invalid, and a signed-out reader', async () => {
    const { cookie } = await signedIn()
    for (const body of [{ query: 'a' }, { query: 'austen', page: 21 }, { query: 'austen', id: 1 }, 'nonsense'])
      expect(await answer(await search(cookie, body)), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    expect(await answer(await search(cookie, { query: 'x'.repeat(1100) }))).toEqual([413, { error: 'invalid' }])
    expect(await answer(await search(null, { query: 'austen' }))).toEqual([401, { error: 'signed_out' }])
  })

  it('answers Gutenberg’s failures in plain codes', async () => {
    const { cookie } = await signedIn()
    vi.useFakeTimers({ toFake: ['Date'] })
    for (const [query, status, error] of [
      [STUB_QUERIES.busy, 503, 'busy'],
      [STUB_QUERIES.error, 502, 'unavailable'],
      [STUB_QUERIES.away, 502, 'unavailable'],
    ] as const) {
      vi.setSystemTime(Date.now() + 1000)
      expect(await answer(await search(cookie, { query })), query).toEqual([status, { error }])
    }
  })

  it('holds a reader to 60 searches an hour, and counts each reader apart', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    for (let i = 0; i < GUTENBERG_SEARCH_LIMIT.max; i++) expect(takeGutenberg('search', user.id)).toBeNull()
    expect(GUTENBERG_SEARCH_LIMIT.max).toBe(60)
    const [status, body] = await answer(await search(cookie, { query: STUB_QUERIES.found }))
    expect([status, body.error, Date.parse(body.retryAt) > Date.now()]).toEqual([429, 'limited', true])
    expect((await search(other.cookie, { query: STUB_QUERIES.found })).status).toBe(200)
  })
})

describe('POST /account/books/gutenberg/file', () => {
  it('answers the book’s EPUB as a private download Folio doesn’t keep', async () => {
    const { cookie } = await signedIn()
    const response = await file(cookie, { id: 1342 })
    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toEqual({
      'content-type': 'application/epub+zip',
      'content-length': String(STUB_EPUB.length),
      'content-disposition': 'attachment; filename="pg1342.epub"',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    })
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(STUB_EPUB))
  })

  it('refuses a bad id as invalid, and a signed-out reader', async () => {
    const { cookie } = await signedIn()
    for (const body of [{ id: 0 }, { id: 1_000_000 }, { id: '1342' }, { id: 1342, query: 'x' }])
      expect(await answer(await file(cookie, body)), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    expect(await answer(await file(null, { id: 1342 }))).toEqual([401, { error: 'signed_out' }])
  })

  it('answers a missing book, a file too large, another host and a busy Gutenberg in plain codes', async () => {
    const { cookie } = await signedIn()
    vi.useFakeTimers({ toFake: ['Date'] })
    for (const [id, status, error] of [
      [STUB_BOOKS.missing, 404, 'not_found'],
      [STUB_BOOKS.huge, 413, 'too_large'],
      [STUB_BOOKS.away, 502, 'unavailable'],
      [STUB_BOOKS.notZip, 502, 'unavailable'],
      [STUB_BOOKS.busy, 503, 'busy'],
    ] as const) {
      vi.setSystemTime(Date.now() + 1000)
      expect(await answer(await file(cookie, { id })), String(id)).toEqual([status, { error }])
    }
  })

  it('holds a reader to 20 downloads an hour, apart from their searches', async () => {
    const { user, cookie } = await signedIn()
    for (let i = 0; i < GUTENBERG_FILE_LIMIT.max; i++) expect(takeGutenberg('file', user.id)).toBeNull()
    expect(GUTENBERG_FILE_LIMIT.max).toBe(20)
    const [status, body] = await answer(await file(cookie, { id: 1342 }))
    expect([status, body.error, typeof body.retryAt]).toEqual([429, 'limited', 'string'])
    expect((await search(cookie, { query: STUB_QUERIES.found })).status).toBe(200)
  })

  it('downloads at most two files at once across the server, and says busy to a third', async () => {
    const [first, second, third] = [await signedIn(), await signedIn(), await signedIn()]
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const held = {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        await gate
        return stubFetch(input, init)
      }) as typeof fetch,
    }
    expect(DOWNLOADS_IN_FLIGHT).toBe(2)
    const downloads = [file(first.cookie, { id: 1342 }, held), file(second.cookie, { id: 158 }, held)]
    await vi.waitFor(async () =>
      expect(await answer(await file(third.cookie, { id: 161 }))).toEqual([503, { error: 'busy' }]),
    )
    open()
    const sent = await Promise.all(downloads)
    expect(sent.map((r) => r.status)).toEqual([200, 200])
    await Promise.all(sent.map((r) => r.arrayBuffer()))
    resetGutenberg()
    expect((await file(third.cookie, { id: 161 })).status).toBe(200)
  })

  it('holds a download’s place until its file has been sent, or the reader stops taking it', async () => {
    const readers = [await signedIn(), await signedIn(), await signedIn()]
    vi.useFakeTimers({ toFake: ['Date'] })
    const take = async (cookie: string, id: number) => {
      vi.setSystemTime(Date.now() + 1000)
      return file(cookie, { id }, options)
    }
    const [first, second] = [await take(readers[0]?.cookie ?? '', 1342), await take(readers[1]?.cookie ?? '', 158)]
    expect([first.status, second.status]).toEqual([200, 200])
    expect(await answer(await take(readers[2]?.cookie ?? '', 161))).toEqual([503, { error: 'busy' }])
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array(STUB_EPUB))
    const third = await take(readers[2]?.cookie ?? '', 161)
    expect(third.status).toBe(200)
    expect(await answer(await take(readers[0]?.cookie ?? '', 105))).toEqual([503, { error: 'busy' }])
    await second.body?.cancel()
    const fourth = await take(readers[0]?.cookie ?? '', 105)
    expect(fourth.status).toBe(200)
    await Promise.all([third.arrayBuffer(), fourth.arrayBuffer()])
  })

  it('frees a place after 10 minutes even if the reader never takes the file', async () => {
    const { cookie } = await signedIn()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const held = [await file(cookie, { id: 1342 })]
    vi.setSystemTime(Date.now() + 1000)
    held.push(await file(cookie, { id: 158 }))
    vi.setSystemTime(Date.now() + 1000)
    expect((await file(cookie, { id: 161 })).status).toBe(503)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect((await file(cookie, { id: 161 })).status).toBe(200)
  })

  it('stops asking Gutenberg when the reader’s request is cancelled', async () => {
    const { cookie } = await signedIn()
    const signals: AbortSignal[] = []
    const watching = {
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.signal) signals.push(init.signal)
        return stubFetch(input, init)
      }) as typeof fetch,
    }
    const leaving = new AbortController()
    const request = new Request(`${origin}/account/books/gutenberg/file`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie },
      body: JSON.stringify({ id: 1342 }),
      signal: leaving.signal,
    })
    const response = await handleGutenbergFile(request, watching)
    await response.arrayBuffer()
    expect(signals[0]?.aborted).toBe(false)
    leaving.abort()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
  })

  it('counts a download against the hour only when a place was free, so busy answers cost nothing', async () => {
    const { user, cookie } = await signedIn()
    const places = [enterDownload(), enterDownload()]
    for (let i = 0; i < GUTENBERG_FILE_LIMIT.max + 5; i++)
      expect((await file(cookie, { id: 1342 })).status, String(i)).toBe(503)
    for (const release of places) release?.()
    const sent = await file(cookie, { id: 1342 })
    expect(sent.status).toBe(200)
    await sent.arrayBuffer()
    for (let i = 1; i < GUTENBERG_FILE_LIMIT.max; i++) expect(takeGutenberg('file', user.id)).toBeNull()
    expect(takeGutenberg('file', user.id)).not.toBeNull()
  })
})

describe('with FREE_BOOKS=off', () => {
  it('answers 404 to every request, signed in or not, and asks Gutenberg nothing', async () => {
    const { cookie } = await signedIn()
    config.gutenbergBase = null
    const asked = vi.fn(stubFetch)
    for (const response of [
      await search(cookie, { query: STUB_QUERIES.found }, { fetch: asked }),
      await search(null, { query: STUB_QUERIES.found }, { fetch: asked }),
      await file(cookie, { id: 1342 }, { fetch: asked }),
      await file(null, 'nonsense', { fetch: asked }),
    ])
      expect(await answer(response)).toEqual([404, { error: 'not_found' }])
    expect(asked).not.toHaveBeenCalled()
  })
})
