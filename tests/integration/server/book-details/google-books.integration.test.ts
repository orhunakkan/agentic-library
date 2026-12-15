import { readFileSync } from 'node:fs'
import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'

/** The Google Books key getConfig answers with, which each test sets; null is a server without one. */
const configured = vi.hoisted(() => ({ key: null as string | null }))

vi.mock('~/server/config.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/config.ts')>()
  const parsed = actual.parseConfig(process.env)
  return { ...actual, getConfig: () => ({ ...parsed, googleBooksApiKey: configured.key }) }
})

import { handleFillDetails } from '~/server/book-details/actions'
import { googleCover, resetGoogleBooks, searchIsbn } from '~/server/book-details/google-books'
import { resetOpenLibrary } from '~/server/book-details/open-library'
import { fetchedCover, setCover } from '~/server/book-details/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { finishImport, loadBookPage, startImport, storeChapter } from '~/server/user-books'
import { type BookDetails, NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { googleBooksStub, STUB_VOLUMES } from '../../../stubs/google-books-stub'
import { openLibraryStub, STUB_ISBNS } from '../../../stubs/open-library-stub'
import { forgetTurns, turnAt } from '../../../support/server/pace'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { sessionCookie, testUser } from '../../../support/server/users'

const KEY = 'test-google-books-key-0123456789'
const db = () => getDb()
const origin = getConfig().appOrigin

afterAll(async () => {
  await closeDb()
})

/** Every address asked, in order. */
const sent: URL[] = []
const stubFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input)
  sent.push(url)
  const { openLibraryBase, openLibraryCoversBase } = getConfig()
  for (const [base, kind] of [
    [openLibraryBase, 'api'],
    [openLibraryCoversBase, 'covers'],
  ] as const)
    if (url.href.startsWith(base))
      return openLibraryStub(new Request(`http://stub/${kind}${url.href.slice(base.length)}`, init))
  return googleBooksStub(url)
}) as typeof fetch

const askedGoogle = () => sent.filter((url) => /google/.test(url.hostname))

beforeEach(async () => {
  configured.key = KEY
  resetOpenLibrary()
  resetGoogleBooks()
  await forgetTurns()
  sent.length = 0
})

/** A reader's saved book with these details, and the reader's session cookie. */
async function ready(details: Partial<BookDetails>) {
  const user = await testUser(db(), 'reader', PASSWORD_HASH, 'member')
  const meta = {
    title: 'Field Notes',
    author: 'Ada',
    language: 'en',
    details: { ...NO_DETAILS, ...details },
    chapterCount: 1,
  }
  const start = await startImport(db(), user.id, meta, new Date(), DEFAULT_LIMITS)
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), user.id, start.id, 0, { title: 'Morning', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), user.id, start.id, null)).toBe('ok')
  return { user, bookId: start.id, cookie: await sessionCookie(db(), user.id) }
}

const events = (event: string) =>
  raw<{ detail: Record<string, unknown> }[]>`select detail from audit_events where event = ${event} order by id`

async function fill(cookie: string, id: string) {
  const request = new Request(`${origin}/account/books/${id}/fill-details`, {
    method: 'POST',
    headers: { origin, cookie },
  })
  const response = await handleFillDetails(request, id, { fetch: stubFetch })
  return [response.status, await response.json()]
}

const ALL = { cover: true, description: true, year: true }
const NONE = { cover: false, description: false, year: false }

describe('filling in a new book’s details from Google Books', () => {
  it('uses Google Books for an ISBN Open Library doesn’t know', async () => {
    const { user, bookId, cookie } = await ready({ isbn: STUB_ISBNS.none })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: ALL, source: 'google-books' }])
    expect(await loadBookPage(db(), user.id, bookId)).toMatchObject({
      title: 'Field Notes',
      author: 'Ada',
      openLibraryWork: null,
      details: {
        isbn: STUB_ISBNS.none,
        description: 'A year by the harbour.\n\nWith gulls.',
        publishedYear: 2019,
        publisher: null,
      },
      cover: { source: 'google-books', width: 400, height: 600 },
    })
    expect((await events('book.cover_changed')).map((event) => event.detail)).toEqual([
      { bookId, source: 'google-books' },
    ])
    const [search, cover] = askedGoogle()
    expect(search?.pathname).toBe('/books/v1/volumes')
    expect(Object.fromEntries(search?.searchParams ?? [])).toMatchObject({
      q: `isbn:${STUB_ISBNS.none}`,
      key: KEY,
      maxResults: '5',
    })
    expect(cover?.protocol).toBe('https:')
    expect(cover?.searchParams.has('key')).toBe(false)
    expect(await events('book.looked_up')).toHaveLength(1)
  })

  it('never asks Google Books without a key', async () => {
    configured.key = null
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.none })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE }])
    expect(await searchIsbn(STUB_ISBNS.none, { fetch: stubFetch })).toBeNull()
    expect(askedGoogle()).toEqual([])
  })

  it('doesn’t ask Google Books when Open Library gave a cover or a description', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.lost })
    expect(await fill(cookie, bookId)).toMatchObject([200, { changed: { cover: true }, source: 'open-library' }])
    expect(askedGoogle()).toEqual([])
  })

  it('doesn’t ask Google Books when the year was all the book lacked, and Open Library gave it', async () => {
    const { user, bookId, cookie } = await ready({ isbn: STUB_ISBNS.bare, description: 'Mine.' })
    const bytes = new Uint8Array(readFileSync(new URL('../../../fixtures/images/cover.jpg', import.meta.url)))
    const { cover } = fetchedCover({ ok: true, value: bytes }, 'upload')
    if (!cover) throw new Error('the fixture is not a cover')
    await setCover(db(), user.id, bookId, cover)
    expect(await fill(cookie, bookId)).toEqual([200, { changed: { ...NONE, year: true }, source: 'open-library' }])
    expect(askedGoogle()).toEqual([])
  })

  it('asks Google Books when Open Library’s match has neither a cover nor a description', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.bare })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: ALL, source: 'google-books' }])
  })

  it('asks Google Books when Open Library is down', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.error })
    expect(await fill(cookie, bookId)).toMatchObject([200, { changed: ALL, source: 'google-books' }])
  })

  it('changes nothing, and answers 200, when both are busy', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.busy })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE, problem: 'busy' }])
  })

  it('takes nothing from a volume that doesn’t carry the ISBN', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.other })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE }])
    expect(askedGoogle().map((url) => url.hostname)).toEqual(['www.googleapis.com'])
  })
})

describe('asking Google Books', () => {
  const coverOf = (id: string) =>
    googleCover(`https://books.google.com/books/content?id=${id}&zoom=1`, { fetch: stubFetch })

  it('follows a cover’s redirect to Google’s other picture host, and none away from Google', async () => {
    expect((await coverOf(STUB_VOLUMES.redirect)).ok).toBe(true)
    expect(await coverOf(STUB_VOLUMES.away)).toEqual({ ok: false, problem: 'unavailable' })
    expect(sent.map((url) => url.hostname)).not.toContain('evil.example')
  })

  it('never writes the key to the log', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await searchIsbn(STUB_ISBNS.busy, { fetch: stubFetch })).toEqual({ ok: false, problem: 'busy' })
      const failing = (async (url: URL) => Promise.reject(new TypeError(`fetch failed: ${url}`))) as typeof fetch
      expect(await searchIsbn(STUB_ISBNS.none, { fetch: failing })).toEqual({ ok: false, problem: 'unavailable' })
      const lines = logged.mock.calls.map((call) => call.join(' '))
      expect(lines).toHaveLength(2)
      expect(lines.join('\n')).toContain('/books/v1/volumes')
      expect(lines.join('\n')).not.toContain(KEY)
    } finally {
      logged.mockRestore()
    }
  })

  it('answers the same search from its cache', async () => {
    await searchIsbn(STUB_ISBNS.none, { fetch: stubFetch })
    await searchIsbn(STUB_ISBNS.none, { fetch: stubFetch })
    expect(sent).toHaveLength(1)
  })

  it('answers busy, and sends nothing, when its turn is too far away, whatever Open Library’s is', async () => {
    await turnAt('google-books', Date.now() + 6000)
    expect(await searchIsbn(STUB_ISBNS.none, { fetch: stubFetch })).toEqual({ ok: false, problem: 'busy' })
    expect(sent).toEqual([])
  })
})
