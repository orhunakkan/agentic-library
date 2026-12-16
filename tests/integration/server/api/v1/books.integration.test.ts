import { afterAll, describe, expect } from 'vitest'
import { handleBook, handleBooks } from '~/server/api/v1/books'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { API_READ_LIMIT } from '~/server/rate-limit'
import { saveBatch } from '~/server/sync/store'
import type { ApiBook, ApiPage } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { apiReader, get, origin, read } from '../../../../support/server/api'
import { readyAudiobook, readyEbook } from '../../../../support/server/audiobooks'
import { it, raw } from '../../../../support/server/db-test'
import { fillPace } from '../../../../support/server/pace'

afterAll(async () => {
  await closeDb()
})

const CATALOGUE = [
  'confessions-of-al-ghazzali',
  'fixture-code-book',
  'fixture-figure-book',
  'pride-and-prejudice',
  'the-prophet',
]

const list = async (o: { bearer?: string; cookie?: string }) => {
  const [status, body] = await read(await handleBooks(get('/api/v1/books', o)))
  return { status, body: body as ApiPage<ApiBook> }
}

const one = (slug: string, o: { bearer?: string; cookie?: string }) => handleBook(get(`/api/v1/books/${slug}`, o), slug)

describe('GET /api/v1/books', () => {
  it('lists the reader’s books, articles and audiobooks, then the catalogue, with absolute links', async () => {
    const { user, token } = await apiReader()
    const book = await readyEbook(raw, user.id, { title: 'Mine', author: 'Me' })
    const article = await readyEbook(raw, user.id, { title: 'A post', articleUrl: 'https://example.com/post' })
    const audio = await readyAudiobook(raw, user.id)

    const { status, body } = await list({ bearer: token })
    expect(status).toBe(200)
    expect(body.next).toBeNull()
    const slugs = body.items.map((item) => item.book)
    expect(slugs.slice(0, 3).sort()).toEqual(
      [privateBookSlug(book), privateBookSlug(article), privateBookSlug(audio)].sort(),
    )
    expect(slugs.slice(3).sort()).toEqual(CATALOGUE)

    const mine = body.items.find((item) => item.book === privateBookSlug(book))
    expect(mine).toEqual({
      book: privateBookSlug(book),
      source: 'mine',
      kind: 'book',
      title: 'Mine',
      author: 'Me',
      language: 'en',
      addedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      url: `${origin}/account/books/${book}`,
      articleUrl: null,
      archivedAt: null,
      place: null,
      finishedAt: null,
      highlights: 0,
      cards: 0,
    })
    expect(Object.keys(mine ?? {})).toEqual([
      'book',
      'source',
      'kind',
      'title',
      'author',
      'language',
      'addedAt',
      'url',
      'articleUrl',
      'archivedAt',
      'place',
      'finishedAt',
      'highlights',
      'cards',
    ])
    expect(body.items.find((item) => item.book === privateBookSlug(article))).toMatchObject({
      kind: 'article',
      articleUrl: 'https://example.com/post',
      url: `${origin}/account/books/${article}`,
    })
    expect(body.items.find((item) => item.book === privateBookSlug(audio))).toMatchObject({ kind: 'audiobook' })
    expect(body.items.find((item) => item.book === 'pride-and-prejudice')).toEqual({
      book: 'pride-and-prejudice',
      source: 'catalogue',
      kind: 'book',
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      language: 'en-GB',
      addedAt: null,
      url: `${origin}/library/jane-austen/pride-and-prejudice`,
      articleUrl: null,
      archivedAt: null,
      place: null,
      finishedAt: null,
      highlights: 0,
      cards: 0,
    })
  })

  it('carries where the reader is, when they finished, and their highlight and card counts', async () => {
    const { user, token } = await apiReader()
    const book = await readyEbook(raw, user.id)
    const at = Date.parse('2026-11-30T10:00:00Z')
    await saveBatch(getDb(), user.id, 'Phone', {
      reading: [
        { ref: refFor('pride-and-prejudice'), chapter: 'chapter-3', page: 2, at },
        { ref: refFor(privateBookSlug(book)), chapter: 'one', page: 1, at: at + 1000 },
      ],
      listening: [],
      settings: null,
    })
    await raw`insert into book_reads (user_id, book_slug, finished_at)
      values (${user.id}, 'pride-and-prejudice', '2025-06-01T08:00:00Z'),
        (${user.id}, 'pride-and-prejudice', '2026-12-01T08:00:00Z')`
    await raw`insert into book_status (user_id, book_slug, status) values (${user.id}, 'pride-and-prejudice', 'finished')`
    for (const exact of ['one', 'two'])
      await raw`
        insert into highlights
          (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
        values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 0, 3, ${exact}, '', '', 'yellow')`
    await raw`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
      values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'Front', 'Back', 'flashcards')`

    const { body } = await list({ bearer: token })
    expect(body.items.find((item) => item.book === 'pride-and-prejudice')).toMatchObject({
      place: {
        label: 'Ch. 3 · p. 2',
        chapterTitle: 'Chapter 3',
        url: `${origin}/read/pride-and-prejudice/chapter-3/2`,
        at: '2026-11-30T10:00:00.000Z',
        device: 'Phone',
      },
      finishedAt: '2026-12-01T08:00:00.000Z',
      highlights: 2,
      cards: 1,
    })
    expect(body.items.find((item) => item.book === privateBookSlug(book))?.place).toEqual({
      label: 'Ch. 1 · p. 1',
      chapterTitle: 'Chapter one',
      url: `${origin}/read/${privateBookSlug(book)}/one`,
      at: '2026-11-30T10:00:01.000Z',
      device: 'Phone',
    })
  })

  it('reads the same list with the session cookie', async () => {
    const { token, cookie } = await apiReader()
    const byToken = await list({ bearer: token })
    const byCookie = await list({ cookie })
    expect(byCookie.status).toBe(200)
    expect(byCookie.body).toEqual(byToken.body)
  })

  it('never lists another reader’s books, and leaves out a catalogue book the reader removed', async () => {
    const { user, token } = await apiReader()
    const other = await apiReader()
    await readyEbook(raw, other.user.id, { title: 'Not yours' })
    await readyEbook(raw, user.id, { title: 'Uploading', uploading: true })
    await raw`insert into removed_books (user_id, book_slug) values (${user.id}, 'the-prophet')`
    const { body } = await list({ bearer: token })
    expect(body.items.map((item) => item.book).sort()).toEqual(CATALOGUE.filter((slug) => slug !== 'the-prophet'))
  })

  it('answers 401 with a Bearer challenge when signed out, and invalid_token for a token it doesn’t know', async () => {
    const plain = await handleBooks(get('/api/v1/books'))
    expect(await read(plain)).toEqual([401, { error: 'signed_out' }])
    expect(plain.headers.get('www-authenticate')).toBe('Bearer')
    const bad = await handleBooks(get('/api/v1/books', { bearer: `folio_at_${'b'.repeat(43)}` }))
    expect(bad.status).toBe(401)
    expect(bad.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"')
  })

  it('answers 429 limited with Retry-After past 600 reads an hour, cookie reads counting too', async () => {
    const { user, token, cookie } = await apiReader()
    await fillPace('api-read', String(user.id), API_READ_LIMIT.max - 1)
    expect((await handleBooks(get('/api/v1/books', { cookie }))).status).toBe(200)
    const limited = await handleBooks(get('/api/v1/books', { bearer: token }))
    expect(limited.status).toBe(429)
    const body = (await limited.json()) as { error: string; retryAt: string }
    expect(body.error).toBe('limited')
    const wait = Date.parse(body.retryAt) - Date.now()
    expect(wait).toBeGreaterThan(API_READ_LIMIT.windowMs - 60_000)
    /** The server worked it out a moment before this test did, so it can be one second more. */
    const retryAfter = Number(limited.headers.get('retry-after'))
    expect(retryAfter - Math.ceil(wait / 1000)).toBeGreaterThanOrEqual(0)
    expect(retryAfter - Math.ceil(wait / 1000)).toBeLessThanOrEqual(1)
    expect(limited.headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('GET /api/v1/books/<slug>', () => {
  it('answers one of the reader’s books with its chapters, linked absolutely', async () => {
    const { user, token } = await apiReader()
    const book = await readyEbook(raw, user.id, { title: 'Mine' })
    const [status, body] = await read(await one(privateBookSlug(book), { bearer: token }))
    expect(status).toBe(200)
    expect(body).toMatchObject({
      book: privateBookSlug(book),
      source: 'mine',
      title: 'Mine',
      chapters: [{ title: 'Chapter one', url: `${origin}/read/${privateBookSlug(book)}/one` }],
    })
  })

  it('answers a catalogue book with its chapters in order', async () => {
    const { token } = await apiReader()
    const [status, body] = await read(await one('pride-and-prejudice', { bearer: token }))
    expect(status).toBe(200)
    const { chapters } = body as { chapters: { title: string; url: string }[] }
    expect(chapters).toHaveLength(61)
    expect(chapters[0]).toEqual({ title: 'Chapter 1', url: `${origin}/read/pride-and-prejudice/chapter-1` })
    expect(chapters[2]).toEqual({ title: 'Chapter 3', url: `${origin}/read/pride-and-prejudice/chapter-3` })
  })

  it('answers an audiobook with no chapters to read', async () => {
    const { user, token } = await apiReader()
    const audio = await readyAudiobook(raw, user.id)
    const [status, body] = await read(await one(privateBookSlug(audio), { bearer: token }))
    expect(status).toBe(200)
    expect(body).toMatchObject({ kind: 'audiobook', chapters: [] })
  })

  it('answers 404 for another reader’s book, one not ready, one that isn’t there and a malformed slug', async () => {
    const { user, token } = await apiReader()
    const other = await apiReader()
    const theirs = await readyEbook(raw, other.user.id)
    const uploading = await readyEbook(raw, user.id, { uploading: true })
    for (const slug of [
      privateBookSlug(theirs),
      privateBookSlug(uploading),
      privateBookSlug('0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'),
      'no-such-book',
      'Not a slug',
    ])
      expect(await read(await one(slug, { bearer: token })), slug).toEqual([404, { error: 'not_found' }])
  })
})
