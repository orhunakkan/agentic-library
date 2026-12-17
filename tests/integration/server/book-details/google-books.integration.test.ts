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

import { handleApply, handleFillDetails, handleLookup } from '~/server/book-details/actions'
import { findByIsbn } from '~/server/book-details/auto'
import { googleCover, resetGoogleBooks, searchIsbn } from '~/server/book-details/google-books'
import { resetOpenLibrary } from '~/server/book-details/open-library'
import { applyMatch, fetchedCover, setCover } from '~/server/book-details/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { LOOKUP_LIMIT } from '~/server/rate-limit'
import { finishImport, loadBookPage, startImport, storeChapter } from '~/server/user-books'
import { type BookDetails, FILLED_FIELDS, NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { googleBooksStub, STUB_GOOGLE_TITLES, STUB_VOLUMES } from '../../../stubs/google-books-stub'
import { openLibraryStub, STUB_ISBNS, STUB_TITLES } from '../../../stubs/open-library-stub'
import { forgetTurns, turnAt } from '../../../support/server/pace'
import { spend } from '../../../support/server/quota'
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

function fixtureCover() {
  const bytes = new Uint8Array(readFileSync(new URL('../../../fixtures/images/cover.jpg', import.meta.url)))
  const { cover } = fetchedCover({ ok: true, value: bytes }, 'upload')
  if (!cover) throw new Error('the fixture is not a cover')
  return cover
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

const NONE = { cover: false, description: false, year: false, publisher: false, series: false }
const ALL = { ...NONE, cover: true, description: true, year: true, publisher: true }

describe('filling in a new book’s details from Google Books', () => {
  it('uses Google Books for an ISBN Open Library doesn’t know', async () => {
    const { user, bookId, cookie } = await ready({ isbn: STUB_ISBNS.none })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: ALL, offered: false, source: 'google-books' }])
    expect(await loadBookPage(db(), user.id, bookId)).toMatchObject({
      title: 'Field Notes',
      author: 'Ada',
      openLibraryWork: null,
      details: {
        isbn: STUB_ISBNS.none,
        description: 'A year by the harbour.\n\nWith gulls.',
        publishedYear: 2019,
        publisher: 'Quay Press',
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
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE, offered: false }])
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
    await setCover(db(), user.id, bookId, fixtureCover())
    expect(await fill(cookie, bookId)).toEqual([
      200,
      { changed: { ...NONE, year: true }, offered: false, source: 'open-library' },
    ])
    expect(askedGoogle()).toEqual([])
  })

  it('doesn’t ask Google Books for a publisher or a series alone', async () => {
    const { user, bookId, cookie } = await ready({ isbn: STUB_ISBNS.bare, description: 'Mine.', publishedYear: 1950 })
    await setCover(db(), user.id, bookId, fixtureCover())
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE, offered: false }])
    expect(askedGoogle()).toEqual([])
  })

  it('keeps Open Library’s series, year and publisher when only Google Books has a description', async () => {
    const isbn = '9780000000088'
    const fetchOf = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.pathname.endsWith('/search.json'))
        return Response.json({
          docs: [
            {
              key: '/works/OL405W',
              title: 'The Harbour Year',
              first_publish_year: 2018,
              series_name: ['Harbours'],
              series_position: ['3'],
              editions: { docs: [{ publisher: ['Old Quay'], isbn: [isbn] }] },
            },
          ],
        })
      if (url.pathname === '/books/v1/volumes')
        return Response.json({
          items: [
            {
              id: STUB_VOLUMES.full,
              volumeInfo: {
                title: 'The Harbour Year',
                description: 'By the harbour.',
                industryIdentifiers: [{ identifier: isbn }],
              },
            },
          ],
        })
      return stubFetch(input, init)
    }) as typeof fetch
    expect(await findByIsbn(isbn, FILLED_FIELDS, { fetch: fetchOf })).toEqual({
      found: {
        source: 'google-books',
        isbn,
        description: 'By the harbour.',
        publishedYear: 2018,
        publisher: 'Old Quay',
        series: 'Harbours',
        seriesNumber: 3,
        cover: null,
        work: 'OL405W',
      },
      known: true,
      problem: null,
    })
  })

  it('asks Google Books when Open Library’s match has neither a cover nor a description', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.bare })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: ALL, offered: false, source: 'google-books' }])
  })

  it('asks Google Books when Open Library is down', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.error })
    expect(await fill(cookie, bookId)).toMatchObject([200, { changed: ALL, source: 'google-books' }])
  })

  it('changes nothing, and answers 200, when both are busy', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.busy })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE, offered: false, problem: 'busy' }])
  })

  it('takes nothing from a volume that doesn’t carry the ISBN', async () => {
    const { bookId, cookie } = await ready({ isbn: STUB_ISBNS.other })
    expect(await fill(cookie, bookId)).toEqual([200, { changed: NONE, offered: false }])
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

const posting = (cookie: string, path: string, body: object) =>
  new Request(`${origin}/account/books/${path}`, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

async function lookup(cookie: string, body: object) {
  const response = await handleLookup(posting(cookie, 'lookup', body), { fetch: stubFetch })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function apply(cookie: string, id: string, body: object) {
  const response = await handleApply(posting(cookie, `${id}/open-library`, body), id, { fetch: stubFetch })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const FROM_GOOGLE = {
  source: 'google-books',
  volume: STUB_VOLUMES.full,
  title: 'The Harbour Year',
  author: 'Ada Archer',
  year: 2019,
  thumb: expect.stringMatching(/^https:\/\/books\.google\.com\/books\/content\?id=fullVolume01&/),
}

describe('Google Books in Find cover and details', () => {
  it('lists Google Books’ matches after Open Library’s for an ISBN, for one unit of the quota', async () => {
    const { bookId, cookie } = await ready({})
    const found = await lookup(cookie, { book: bookId, title: '', isbn: STUB_ISBNS.bare })
    expect(found).toEqual({
      status: 200,
      body: { matches: [expect.objectContaining({ source: 'open-library', work: 'OL405W' }), FROM_GOOGLE] },
    })
    expect((await events('book.looked_up')).map((event) => event.detail)).toEqual([
      { bookId, kind: 'search', by: 'isbn', matches: 2 },
    ])
  })

  it('lists Google Books’ matches for a title and author too, each asked for as a phrase', async () => {
    const { bookId, cookie } = await ready({})
    const { body } = await lookup(cookie, { book: bookId, title: 'The "Harbour" Year', author: 'Archer, Ada “A.”' })
    expect((body.matches as { source: string }[]).map((match) => match.source)).toEqual([
      ...Array(5).fill('open-library'),
      'google-books',
    ])
    expect(Object.fromEntries(askedGoogle()[0]?.searchParams ?? [])).toMatchObject({
      q: 'intitle:"The Harbour Year" inauthor:"Ada A. Archer"',
      printType: 'books',
    })
    await lookup(cookie, { book: bookId, title: 'The Harbour Year' })
    expect(askedGoogle().at(-1)?.searchParams.get('q')).toBe('intitle:"The Harbour Year"')
  })

  it('asks both sites again without the subtitle when the whole title finds nothing', async () => {
    const { bookId, cookie } = await ready({})
    const title = `${STUB_TITLES.sapiens}: A Brief History of Humankind`
    const { body } = await lookup(cookie, { book: bookId, title, author: 'Yuval Noah Harari' })
    expect(body.matches).toMatchObject([{ work: 'OL17075811W' }, { source: 'google-books' }])
    expect(sent.map((url) => url.searchParams.get('title')).filter(Boolean)).toEqual([title, STUB_TITLES.sapiens])
    sent.length = 0
    await lookup(cookie, { book: bookId, title: `${STUB_GOOGLE_TITLES.none}: A Subtitle` })
    expect(askedGoogle().map((url) => url.searchParams.get('q'))).toEqual([
      `intitle:"${STUB_GOOGLE_TITLES.none}: A Subtitle"`,
      `intitle:"${STUB_GOOGLE_TITLES.none}"`,
    ])
  })

  it('asks Open Library alone without a key', async () => {
    configured.key = null
    const { bookId, cookie } = await ready({})
    await lookup(cookie, { book: bookId, title: 'Pride and Prejudice' })
    const { body } = await lookup(cookie, { book: bookId, title: '', isbn: STUB_ISBNS.none })
    expect(body).toEqual({ matches: [] })
    expect(askedGoogle()).toEqual([])
  })

  it('answers with Google Books’ matches when Open Library is down, and fails when both are', async () => {
    const { bookId, cookie } = await ready({})
    const google = await lookup(cookie, { book: bookId, title: '', isbn: STUB_ISBNS.error })
    expect(google).toEqual({ status: 200, body: { matches: [FROM_GOOGLE] } })
    expect((await events('book.looked_up')).at(-1)?.detail).toMatchObject({ matches: 1, problem: 'unavailable' })
    expect(await lookup(cookie, { book: bookId, title: '', isbn: STUB_ISBNS.busy })).toEqual({
      status: 503,
      body: { error: 'busy' },
    })
  })

  it('fails when one site is down and the other found nothing, rather than saying there are no matches', async () => {
    const down = { status: 502, body: { error: 'unavailable' } }
    const { bookId, cookie } = await ready({})
    const failingAt = (host: RegExp) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (host.test(url.hostname)) return new Response('Error', { status: 500 })
        return url.hostname === 'www.googleapis.com' ? Response.json({}) : stubFetch(input, init)
      }) as typeof fetch
    for (const host of [/openlibrary/, /googleapis/]) {
      resetOpenLibrary()
      resetGoogleBooks()
      const request = posting(cookie, 'lookup', { book: bookId, title: '', isbn: STUB_ISBNS.none })
      const response = await handleLookup(request, { fetch: failingAt(host) })
      expect({ status: response.status, body: await response.json() }, String(host)).toEqual(down)
    }
  })

  it('still fails when Open Library is down and there is no key', async () => {
    configured.key = null
    const { bookId, cookie } = await ready({})
    expect(await lookup(cookie, { book: bookId, title: '', isbn: STUB_ISBNS.error })).toEqual({
      status: 502,
      body: { error: 'unavailable' },
    })
  })

  const volume = { source: 'google-books', volume: STUB_VOLUMES.full, useCover: true, useDescription: true }

  it('applies a volume’s description and cover, and fills an empty ISBN and year from it', async () => {
    const { user, bookId, cookie } = await ready({ description: 'Mine.' })
    const { status, body } = await apply(cookie, bookId, volume)
    expect(status).toBe(200)
    expect(body).toMatchObject({
      changed: { description: true, cover: true, isbn: true, year: true, publisher: false, series: false },
      cover: { source: 'google-books', width: 400, height: 600 },
    })
    expect(await loadBookPage(db(), user.id, bookId)).toMatchObject({
      openLibraryWork: null,
      details: {
        description: 'A year by the harbour.\n\nWith gulls.',
        isbn: STUB_ISBNS.none,
        publishedYear: 2019,
      },
      cover: { source: 'google-books' },
    })
    expect(askedGoogle()[0]?.pathname).toBe(`/books/v1/volumes/${STUB_VOLUMES.full}`)
    expect((await events('book.cover_changed')).map((event) => event.detail)).toEqual([
      { bookId, source: 'google-books' },
    ])
  })

  it('keeps the book’s ISBN, year and Open Library work, and takes only what the reader chose', async () => {
    const { user, bookId, cookie } = await ready({ isbn: '9780141439518', publishedYear: 1813, description: 'Mine.' })
    await applyMatch(db(), user.id, bookId, { work: 'OL66554W' })
    const { body } = await apply(cookie, bookId, { ...volume, useCover: false, useDescription: false })
    expect(body).toEqual({ changed: { ...NONE, isbn: false }, cover: null })
    expect(await loadBookPage(db(), user.id, bookId)).toMatchObject({
      openLibraryWork: 'OL66554W',
      details: { isbn: '9780141439518', publishedYear: 1813, description: 'Mine.' },
      cover: null,
    })
    expect(askedGoogle()).toHaveLength(1)
  })

  it('takes a volume’s ISBN and publisher after a search by that ISBN, and neither after one by title', async () => {
    const { user, bookId, cookie } = await ready({})
    const plain = { ...volume, useCover: false, useDescription: false }
    await lookup(cookie, { book: bookId, title: 'Pride and Prejudice' })
    const byTitle = await apply(cookie, bookId, plain)
    expect(byTitle.body).toMatchObject({ changed: { ...NONE, isbn: false, year: true } })
    await lookup(cookie, { book: bookId, title: '', isbn: STUB_ISBNS.none })
    const byIsbn = await apply(cookie, bookId, plain)
    expect(byIsbn.body).toMatchObject({ changed: { ...NONE, isbn: true, publisher: true } })
    expect((await loadBookPage(db(), user.id, bookId))?.details).toMatchObject({
      isbn: STUB_ISBNS.none,
      publisher: 'Quay Press',
      publishedYear: 2019,
    })
  })

  it('applies a volume with no cover, and says when its cover couldn’t be fetched', async () => {
    const { bookId, cookie } = await ready({})
    const bare = await apply(cookie, bookId, { ...volume, volume: STUB_VOLUMES.bare })
    expect(bare.body).toEqual({ changed: { ...NONE, isbn: false }, cover: null })
    const away = await apply(cookie, bookId, { ...volume, volume: STUB_VOLUMES.away })
    expect(away.body).toMatchObject({ changed: { description: true, cover: false }, coverProblem: 'cover-failed' })
  })

  it('is 502 for a volume that can’t be fetched, or once there is no key, and 429 over the quota', async () => {
    const { user, bookId, cookie } = await ready({})
    const refused = { status: 502, body: { error: 'unavailable' } }
    expect(await apply(cookie, bookId, { ...volume, volume: 'noSuchVolume' })).toEqual(refused)
    configured.key = null
    expect(await apply(cookie, bookId, volume)).toEqual(refused)
    expect((await loadBookPage(db(), user.id, bookId))?.details).toEqual(NO_DETAILS)
    /** The two refused applies above each took a unit. */
    await spend(db(), user.id, 'book-lookup', LOOKUP_LIMIT.max - 2)
    expect((await apply(cookie, bookId, volume)).status).toBe(429)
  })
})
