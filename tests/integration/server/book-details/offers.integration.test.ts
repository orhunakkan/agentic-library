import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'

/** Failing once when a test asks it to, and the real thing otherwise. */
vi.mock('~/server/book-details/offers.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/book-details/offers.ts')>()
  return { ...actual, saveOffer: vi.fn(actual.saveOffer) }
})

import { handleBookForm, handleFillDetails, handleOfferCover } from '~/server/book-details/actions'
import { resetLibrivox } from '~/server/book-details/librivox'
import { listOffers, offerFor, saveOffer } from '~/server/book-details/offers'
import { resetOpenLibrary } from '~/server/book-details/open-library'
import { readCover, setCover } from '~/server/book-details/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { deleteBook, loadBookPage } from '~/server/user-books'
import type { DetailsOffer } from '~/shared/content/details-offer'
import { UNKNOWN_AUTHOR } from '~/shared/import/blocks'
import { librivoxStub } from '../../../stubs/librivox-stub'
import { openLibraryStub, STUB_ISBNS, STUB_TITLES } from '../../../stubs/open-library-stub'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { forgetTurns } from '../../../support/server/pace'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { sessionCookie, testUser } from '../../../support/server/users'

const db = () => getDb()
const origin = getConfig().appOrigin
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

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
  return librivoxStub(url)
}) as typeof fetch

beforeEach(async () => {
  resetOpenLibrary()
  resetLibrivox()
  await forgetTurns()
  sent.length = 0
})

async function reader(username = 'reader', lookUp = true) {
  const user = await testUser(db(), username, PASSWORD_HASH, 'member')
  await raw`update users set look_up_titles = ${lookUp} where id = ${user.id}`
  return { userId: user.id, cookie: await sessionCookie(db(), user.id) }
}

const AUSTEN = { title: 'Pride and Prejudice', author: 'Austen, Jane' }
const SAPIENS = { title: 'Sapiens: A Brief History of Humankind', author: 'Harari, Yuval Noah' }

async function fill(cookie: string, id: string, fetch = stubFetch) {
  const request = new Request(`${origin}/account/books/${id}/fill-details`, {
    method: 'POST',
    headers: { origin, cookie },
  })
  const response = await handleFillDetails(request, id, { fetch })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function post(cookie: string, id: string, fields: Record<string, string>) {
  const request = new Request(`${origin}/account/books/${id}`, {
    method: 'POST',
    headers: { origin, cookie },
    body: new URLSearchParams(fields),
  })
  return (await handleBookForm(request, id)).headers.get('location')
}

const coverOf = (cookie: string | null, id: string) =>
  handleOfferCover(new Request(`${origin}/account/books/${id}/offer-cover`, { headers: cookie ? { cookie } : {} }), id)

const events = async (event: string) =>
  (await raw<{ detail: unknown }[]>`select detail from audit_events where event = ${event} order by id`).map(
    ({ detail }) => detail,
  )

const NOTHING = { cover: false, description: false, year: false, publisher: false, series: false }

/** A reader with the setting on and one book, whose match is offered. */
async function offered(book: { title: string; author: string } = SAPIENS) {
  const who = await reader()
  const bookId = await readyEbook(raw, who.userId, book)
  expect(await fill(who.cookie, bookId)).toEqual({ status: 200, body: { changed: NOTHING, offered: true } })
  return { ...who, bookId }
}

describe('looking a new book up by its title and author', () => {
  it('sends nothing and takes no quota while the setting is off, which is the default', async () => {
    const user = await testUser(db(), 'new', PASSWORD_HASH, 'member')
    const bookId = await readyEbook(raw, user.id, AUSTEN)
    const { status, body } = await fill(await sessionCookie(db(), user.id), bookId)
    expect([status, body]).toEqual([200, { changed: NOTHING, offered: false }])
    expect(sent).toEqual([])
    expect(await events('book.looked_up')).toEqual([])
  })

  it('sends no title of a book with an ISBN no site knows while the setting is off', async () => {
    const { userId, cookie } = await reader('reader', false)
    const bookId = await readyEbook(raw, userId, AUSTEN)
    await raw`update user_books set isbn = ${STUB_ISBNS.none} where id = ${bookId}`
    expect((await fill(cookie, bookId)).body).toEqual({ changed: NOTHING, offered: false })
    expect(sent.map((url) => url.searchParams.get('q'))).toEqual([`isbn:${STUB_ISBNS.none}`])
  })

  it('keeps a close match as an offer, for one unit of the quota, and changes nothing about the book', async () => {
    const { userId, bookId } = await offered()
    expect(await loadBookPage(db(), userId, bookId)).toMatchObject({
      title: SAPIENS.title,
      author: SAPIENS.author,
      openLibraryWork: null,
      cover: null,
      details: { description: null, publishedYear: null, series: null },
    })
    const offer = await offerFor(db(), userId, bookId)
    expect(offer).toEqual<DetailsOffer>({
      book: { id: bookId, ...SAPIENS },
      source: 'open-library',
      url: 'https://openlibrary.org/works/OL17075811W',
      title: 'Sapiens: A Brief History of Humankind',
      author: 'Yuval Noah Harari',
      year: 2011,
      description: 'About the work OL17075811W.',
      series: null,
      cover: {
        src: expect.stringMatching(new RegExp(`^/account/books/${bookId}/offer-cover\\?v=[0-9a-f]{8}$`)),
        width: 400,
        height: 600,
      },
      adds: ['cover', 'description', 'year'],
    })
    expect(await listOffers(db(), userId)).toEqual([offer])
    expect(await events('book.looked_up')).toEqual([{ bookId, kind: 'fill', ...NOTHING, offered: true }])
    expect(await events('book.details_changed')).toEqual([])
  })

  it('offers an audiobook its recording on LibriVox', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyAudiobook(raw, userId, [48_567_000])
    await raw`
      update user_books set title = 'The Adventures of Sherlock Holmes', author = 'Arthur Conan Doyle'
      where id = ${bookId}`
    expect((await fill(cookie, bookId)).body).toEqual({ changed: NOTHING, offered: true })
    expect(await offerFor(db(), userId, bookId)).toMatchObject({ source: 'librivox', year: 1892 })
  })

  it('looks up a book whose ISBN no site knows, and not one whose ISBN is known or a site failed on', async () => {
    const { userId, cookie } = await reader()
    const withIsbn = async (isbn: string) => {
      const bookId = await readyEbook(raw, userId, AUSTEN)
      await raw`update user_books set isbn = ${isbn} where id = ${bookId}`
      return (await fill(cookie, bookId)).body
    }
    expect(await withIsbn(STUB_ISBNS.none)).toMatchObject({ offered: true })
    expect(await withIsbn(STUB_ISBNS.bare)).toMatchObject({ offered: false })
    expect(await withIsbn(STUB_ISBNS.error)).toMatchObject({ offered: false, problem: 'unavailable' })
    expect(sent.filter((url) => url.searchParams.has('title'))).toHaveLength(1)
  })

  it('doesn’t look up an article, or a book that has a cover and a description', async () => {
    const { userId, cookie, bookId } = await offered()
    const article = await readyEbook(raw, userId, { ...AUSTEN, articleUrl: 'https://example.com/a' })
    const whole = await readyEbook(raw, userId, AUSTEN)
    await raw`update user_books set description = 'Mine.' where id = ${whole}`
    const cover = await readOfferCover(userId, bookId)
    await setCover(db(), userId, whole, cover)
    sent.length = 0
    for (const id of [article, whole]) expect((await fill(cookie, id)).body).toMatchObject({ offered: false })
    expect(sent).toEqual([])
  })

  it('sends nothing of a book whose author the file didn’t name', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, { title: AUSTEN.title, author: UNKNOWN_AUTHOR })
    expect((await fill(cookie, bookId)).body).toEqual({ changed: NOTHING, offered: false })
    expect(sent).toEqual([])
  })

  it('offers a book a match once, answered or not', async () => {
    const { userId, cookie, bookId } = await offered()
    sent.length = 0
    expect((await fill(cookie, bookId)).body).toEqual({ changed: NOTHING, offered: false })
    await post(cookie, bookId, { intent: 'dismiss-offer' })
    expect((await fill(cookie, bookId)).body).toEqual({ changed: NOTHING, offered: false })
    expect(sent).toEqual([])
    expect(await listOffers(db(), userId)).toEqual([])
  })

  it('keeps the first of two lookups at once, and never reopens an answered one', async () => {
    const { userId, cookie, bookId } = await offered()
    const late = {
      source: 'open-library',
      url: 'https://openlibrary.org/works/OL1W',
      work: 'OL1W',
      title: 'Late',
      author: null,
      description: 'About it.',
      publishedYear: null,
      series: null,
      seriesNumber: null,
      cover: null,
    } as const
    expect(await saveOffer(db(), userId, bookId, late)).toBe(false)
    expect((await offerFor(db(), userId, bookId))?.title).toBe('Sapiens: A Brief History of Humankind')
    await post(cookie, bookId, { intent: 'dismiss-offer' })
    expect(await saveOffer(db(), userId, bookId, late)).toBe(false)
    expect(await offerFor(db(), userId, bookId)).toBeNull()
  })

  it('sends no title once the reader turns the setting off while the ISBN is looked up', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, AUSTEN)
    await raw`update user_books set isbn = ${STUB_ISBNS.none} where id = ${bookId}`
    const turningOff = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await raw`update users set look_up_titles = false where id = ${userId}`
      return stubFetch(input, init)
    }) as typeof fetch
    expect((await fill(cookie, bookId, turningOff)).body).toMatchObject({ offered: false })
    expect(sent.filter((url) => url.searchParams.has('title'))).toEqual([])
  })
})

/** The stored cover of a book's offer, as a cover of its own. */
async function readOfferCover(userId: number, bookId: string) {
  await raw`
    insert into user_book_covers (book_id, media_type, bytes, width, height, source, sha256)
    select book_id, cover_type, cover, cover_width, cover_height, 'upload', cover_sha256
    from book_detail_offers where book_id = ${bookId}`
  const stored = await readCover(db(), userId, bookId)
  await raw`delete from user_book_covers where book_id = ${bookId}`
  if (!stored) throw new Error('the offer has no cover')
  const info = { type: stored.mediaType, width: 400, height: 600 }
  return { bytes: stored.bytes, info, source: 'upload' as const, sha256: 'a'.repeat(64) }
}

describe('a lookup by title that goes wrong', () => {
  it('gives every site together 45 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    try {
      const { userId, cookie } = await reader()
      const bookId = await readyEbook(raw, userId, AUSTEN)
      expect((await fill(cookie, bookId)).body).toEqual({ changed: NOTHING, offered: false, problem: 'unavailable' })
      expect(timeout).toHaveBeenCalledExactlyOnceWith(45_000)
      expect(sent).toEqual([])
    } finally {
      timeout.mockRestore()
    }
  })

  const NOTHING_OFFERED = { changed: NOTHING, offered: false }

  it('answers 200 with the problem when a site is down', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, { title: STUB_TITLES.error, author: 'Ada' })
    expect(await fill(cookie, bookId)).toEqual({ status: 200, body: { ...NOTHING_OFFERED, problem: 'unavailable' } })
  })

  it.each([
    ['a list for an object', { docs: [{ key: ['x'], title: {}, author_name: 7 }] }],
    ['no JSON object', 'text'],
    ['a null answer', null],
  ])('answers 200 and offers nothing for an answer of the wrong shape: %s', async (_what, json) => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, AUSTEN)
    const odd = (async () => Response.json(json)) as typeof fetch
    expect(await fill(cookie, bookId, odd)).toEqual({ status: 200, body: NOTHING_OFFERED })
  })

  it('keeps text with a NUL or half a surrogate pair, without them', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, AUSTEN)
    const odd = (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.pathname.startsWith('/works/')) return Response.json({ description: 'A\u0000bout it.' })
      return Response.json({
        docs: [{ key: '/works/OL1W', title: 'Pride and\u0000 Prejudice\ud83d', author_name: ['Jane\u0000 Austen'] }],
      })
    }) as typeof fetch
    expect((await fill(cookie, bookId, odd)).body).toEqual({ changed: NOTHING, offered: true })
    expect(await offerFor(db(), userId, bookId)).toMatchObject({
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      description: 'About it.',
    })
  })

  it('answers 200 and leaves the book as imported when the offer can’t be kept', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, AUSTEN)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(saveOffer).mockRejectedValueOnce(new Error('refused'))
      expect(await fill(cookie, bookId)).toEqual({ status: 200, body: NOTHING_OFFERED })
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[book lookup by title\] /),
      ])
    } finally {
      errors.mockRestore()
    }
    expect((await loadBookPage(db(), userId, bookId))?.title).toBe(AUSTEN.title)
  })

  it('keeps no offer for a book deleted meanwhile', async () => {
    const { userId, cookie } = await reader()
    const bookId = await readyEbook(raw, userId, AUSTEN)
    const deleting = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await deleteBook(db(), userId, bookId)
      return stubFetch(input, init)
    }) as typeof fetch
    expect((await fill(cookie, bookId, deleting)).body).toMatchObject({ offered: false })
    expect(await raw`select 1 from book_detail_offers`).toHaveLength(0)
  })
})

describe('answering an offer', () => {
  it('fills what the book lacks and records it, and empties the offer', async () => {
    const { userId, cookie, bookId } = await offered()
    expect(await post(cookie, bookId, { intent: 'use-offer' })).toBe(`/account/books/${bookId}?status=offer-used`)
    expect(await loadBookPage(db(), userId, bookId)).toMatchObject({
      title: SAPIENS.title,
      author: SAPIENS.author,
      openLibraryWork: 'OL17075811W',
      details: { description: 'About the work OL17075811W.', publishedYear: 2011, publisher: null },
      cover: { source: 'open-library', width: 400, height: 600 },
    })
    expect(await events('book.details_changed')).toEqual([{ bookId, fields: ['description', 'publishedYear'] }])
    expect(await events('book.cover_changed')).toEqual([{ bookId, source: 'open-library' }])
    expect(await raw`select description, cover, answered_at is not null as answered from book_detail_offers`).toEqual([
      { description: null, cover: null, answered: true },
    ])
    expect(await offerFor(db(), userId, bookId)).toBeNull()
  })

  it('keeps a detail, a cover and a link to Open Library that came meanwhile', async () => {
    const { userId, cookie, bookId } = await offered()
    await raw`update user_books set description = 'Mine.', open_library_work = 'OL1W' where id = ${bookId}`
    await setCover(db(), userId, bookId, await readOfferCover(userId, bookId))
    expect((await offerFor(db(), userId, bookId))?.adds).toEqual(['year'])
    await post(cookie, bookId, { intent: 'use-offer' })
    expect(await loadBookPage(db(), userId, bookId)).toMatchObject({
      openLibraryWork: 'OL1W',
      details: { description: 'Mine.', publishedYear: 2011 },
      cover: { source: 'upload' },
    })
  })

  it('isn’t offered once it would add nothing, and then can’t be used', async () => {
    const { userId, cookie, bookId } = await offered()
    await raw`update user_books set description = 'Mine.', published_year = 2014 where id = ${bookId}`
    await setCover(db(), userId, bookId, await readOfferCover(userId, bookId))
    expect(await offerFor(db(), userId, bookId)).toBeNull()
    expect(await listOffers(db(), userId)).toEqual([])
    expect(await post(cookie, bookId, { intent: 'use-offer' })).toBe(`/account/books/${bookId}?error=offer-gone`)
    /** Nothing will ever come of it, so its cover and description go too. */
    expect((await coverOf(cookie, bookId)).status).toBe(404)
  })

  it('fills a series with its number, and never offers an article one', async () => {
    const { userId, cookie, bookId } = await offered()
    await raw`update book_detail_offers set series = 'Humankind', series_number = 1.5 where book_id = ${bookId}`
    expect(await offerFor(db(), userId, bookId)).toMatchObject({
      series: { name: 'Humankind', number: 1.5 },
      adds: ['cover', 'description', 'year', 'series'],
    })
    await post(cookie, bookId, { intent: 'use-offer' })
    expect((await loadBookPage(db(), userId, bookId))?.details).toMatchObject({
      series: 'Humankind',
      seriesNumber: 1.5,
    })
    const other = await reader('other')
    const article = await readyEbook(raw, other.userId, { ...SAPIENS, articleUrl: 'https://example.com/a' })
    await raw`
      insert into book_detail_offers (book_id, source, url, title, published_year, series)
      values (${article}, 'open-library', 'https://openlibrary.org/works/OL1W', 'Sapiens', 2011, 'Humankind')`
    expect((await offerFor(db(), other.userId, article))?.adds).toEqual(['year'])
    await post(other.cookie, article, { intent: 'use-offer' })
    expect((await loadBookPage(db(), other.userId, article))?.details).toMatchObject({
      publishedYear: 2011,
      series: null,
    })
  })

  it('drops a dismissed one for good, from the list it was on too', async () => {
    const { userId, cookie, bookId } = await offered()
    expect(await post(cookie, bookId, { intent: 'dismiss-offer', from: 'books' })).toBe(
      '/account/books?status=offer-dismissed',
    )
    expect(await listOffers(db(), userId)).toEqual([])
    expect(await raw`select 1 from book_detail_offers where cover is not null or description is not null`).toEqual([])
    expect((await coverOf(cookie, bookId)).status).toBe(404)
    for (const intent of ['use-offer', 'dismiss-offer'])
      expect(await post(cookie, bookId, { intent, from: 'books' })).toBe('/account/books?error=offer-gone')
    expect((await loadBookPage(db(), userId, bookId))?.details.description).toBeNull()
  })

  it('refuses another reader’s, whose cover isn’t shown either', async () => {
    const { userId, cookie, bookId } = await offered()
    const other = await reader('other')
    const gone = `/account/books/${bookId}?error=offer-gone`
    expect(await post(other.cookie, bookId, { intent: 'use-offer' })).toBe(gone)
    expect(await post(other.cookie, bookId, { intent: 'dismiss-offer' })).toBe(gone)
    expect(await offerFor(db(), other.userId, bookId)).toBeNull()
    for (const [who, id] of [
      [other.cookie, bookId],
      [null, bookId],
      [cookie, UNKNOWN_ID],
      [cookie, 'not-a-uuid'],
    ] as const)
      expect((await coverOf(who, id)).status).toBe(404)
    expect(await offerFor(db(), userId, bookId)).not.toBeNull()
  })

  it('shows its cover to its reader, sandboxed and never cached', async () => {
    const { cookie, bookId } = await offered()
    const response = await coverOf(cookie, bookId)
    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/jpeg',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, no-store',
    })
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000)
  })
})

describe('the list of offers', () => {
  it('is the newest first, fifty at most', async () => {
    const { userId, bookId } = await offered()
    await raw`
      with books as (
        insert into user_books (user_id, title, author, language, status, chapter_count, ready_at)
        select ${userId}, 'Book ' || n, 'Ada', 'en', 'ready', 1, now() from generate_series(1, 55) n
        returning id, title
      )
      insert into book_detail_offers (book_id, source, url, title, description, offered_at)
      select id, 'open-library', 'https://openlibrary.org/works/OL1W', title, 'About it.',
        now() + make_interval(mins => substr(title, 6)::int)
      from books`
    const titles = (await listOffers(db(), userId)).map((offer) => offer.title)
    expect(titles).toHaveLength(50)
    expect(titles.slice(0, 2)).toEqual(['Book 55', 'Book 54'])
    expect(await offerFor(db(), userId, bookId)).not.toBeNull()
  })
})
