import { afterAll, describe, expect } from 'vitest'
import {
  handleApiShelf,
  handleApiShelfBook,
  handleApiShelfChange,
  handleApiShelfCreate,
  handleApiShelfDelete,
  handleApiShelves,
} from '~/server/api/v1/shelves'
import { closeDb } from '~/server/db'
import { API_READ_LIMIT, API_WRITE_LIMIT } from '~/server/rate-limit'
import { type ApiPage, type ApiShelf, apiShelfChangeBodySchema, apiShelfCreateBodySchema } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER } from '~/shared/shelves/shelves'
import { apiReader, get, read, type SendOptions, send } from '../../../../support/server/api'
import { readyAudiobook, readyEbook } from '../../../../support/server/audiobooks'
import { it, raw } from '../../../../support/server/db-test'
import { parsed } from '../../../../support/server/openapi'
import { fillPace } from '../../../../support/server/pace'

afterAll(async () => {
  await closeDb()
})

const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

const SHELVES = '/api/v1/shelves'
const SHELF = '/api/v1/shelves/{id}'
const SHELF_BOOK = '/api/v1/shelves/{id}/books/{book}'

/** Each endpoint called as a client calls it, its answer checked against the document: the status and the body. */
const calls = (auth: Pick<SendOptions, 'bearer' | 'cookie' | 'from'>) => {
  const answer = async (path: string, method: Parameters<typeof parsed>[1], response: Response) =>
    [response.status, await parsed(path, method, response)] as const
  return {
    list: async () => answer(SHELVES, 'get', await handleApiShelves(get(SHELVES, auth))),
    create: async (body: unknown) =>
      answer(SHELVES, 'post', await handleApiShelfCreate(send('POST', SHELVES, { ...auth, body }))),
    one: async (id: string) => answer(SHELF, 'get', await handleApiShelf(get(`${SHELVES}/${id}`, auth), id)),
    change: async (id: string, body: unknown) =>
      answer(SHELF, 'patch', await handleApiShelfChange(send('PATCH', `${SHELVES}/${id}`, { ...auth, body }), id)),
    remove: async (id: string) =>
      answer(SHELF, 'delete', await handleApiShelfDelete(send('DELETE', `${SHELVES}/${id}`, auth), id)),
    put: async (id: string, book: string) =>
      answer(
        SHELF_BOOK,
        'put',
        await handleApiShelfBook(send('PUT', `${SHELVES}/${id}/books/${book}`, auth), id, book, true),
      ),
    take: async (id: string, book: string) =>
      answer(
        SHELF_BOOK,
        'delete',
        await handleApiShelfBook(send('DELETE', `${SHELVES}/${id}/books/${book}`, auth), id, book, false),
      ),
  }
}

async function writer() {
  const reader = await apiReader('write')
  return { ...reader, api: calls({ bearer: reader.token }) }
}

/** A shelf made through the API. */
async function made(api: ReturnType<typeof calls>, body: unknown): Promise<ApiShelf> {
  const [status, shelf] = await api.create(body)
  expect(status).toBe(201)
  return shelf as ApiShelf
}

describe('/api/v1/shelves', () => {
  it('makes shelves with and without a book and lists them by name, as the app orders them', async () => {
    const { api } = await writer()
    const empty = await made(api, { name: 'Zebra' })
    expect(empty).toEqual({ id: expect.any(String), name: 'Zebra', kind: 'manual', books: [], rules: null })
    const filled = await made(api, { name: 'apple', book: 'pride-and-prejudice' })
    expect(filled.books).toEqual(['pride-and-prejudice'])
    const [status, list] = await api.list()
    expect(status).toBe(200)
    expect(list).toEqual({ items: [filled, empty], next: null })
    expect(await api.one(filled.id)).toEqual([200, filled])
  })

  it('renames and deletes a shelf', async () => {
    const { api } = await writer()
    const shelf = await made(api, { name: 'To read' })
    expect(await api.change(shelf.id, { name: 'Next' })).toEqual([200, { ...shelf, name: 'Next' }])
    expect(await api.remove(shelf.id)).toEqual([200, { deleted: true }])
    expect(await api.one(shelf.id)).toEqual([404, { error: 'not_found' }])
    expect(await api.remove(shelf.id)).toEqual([404, { error: 'not_found' }])
  })

  it('puts a book on a shelf and takes it off, and repeating either changes nothing', async () => {
    const { api, user } = await writer()
    const mine = privateBookSlug(await readyEbook(raw, user.id))
    const shelf = await made(api, { name: 'To read' })
    const on = { ...shelf, books: [mine] }
    expect(await api.put(shelf.id, mine)).toEqual([200, on])
    expect(await api.put(shelf.id, mine)).toEqual([200, on])
    expect(await api.take(shelf.id, mine)).toEqual([200, shelf])
    expect(await api.take(shelf.id, mine)).toEqual([200, shelf])
  })

  it('answers what a smart shelf’s rules pick now, from everything the books list holds', async () => {
    const { api, user } = await writer()
    const mine = privateBookSlug(await readyEbook(raw, user.id, { author: 'Ada' }))
    const article = privateBookSlug(
      await readyEbook(raw, user.id, { author: 'Ada', articleUrl: 'https://example.com/a' }),
    )
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    const ada = await made(api, { name: 'Ada', rules: { author: 'ada' } })
    expect(ada).toMatchObject({ kind: 'smart', rules: { author: 'ada' } })
    expect(ada.books.slice(0, 3).sort()).toEqual([mine, article, audio].sort())
    expect(ada.books.slice(3).sort()).toEqual(['fixture-code-book', 'fixture-figure-book'])
    const heard = await made(api, { name: 'Heard', rules: { author: 'ada', audio: true } })
    expect(heard.books).toEqual([audio])
    const austen = await made(api, { name: 'Austen', rules: { author: 'austen' } })
    expect(austen.books).toEqual(['pride-and-prejudice'])

    const [, articles] = await api.change(ada.id, { rules: { author: 'ada', kind: 'article' } })
    expect(articles).toMatchObject({ name: 'Ada', rules: { author: 'ada', kind: 'article' }, books: [article] })
    const [, list] = await api.list()
    expect((list as ApiPage<ApiShelf>).items.map((shelf) => shelf.books)).toEqual([
      [article],
      ['pride-and-prejudice'],
      [audio],
    ])
    await raw`insert into removed_books (user_id, book_slug) values (${user.id}, 'pride-and-prejudice')`
    expect(await api.one(austen.id)).toEqual([200, { ...austen, books: [] }])
  })

  it('keeps a shelf’s kind: no book on a smart shelf, no rules on a manual one', async () => {
    const { api } = await writer()
    const smart = await made(api, { name: 'Smart', rules: { rating: 'unrated' } })
    const manual = await made(api, { name: 'Manual' })
    expect(await api.put(smart.id, 'pride-and-prejudice')).toEqual([400, { error: 'invalid' }])
    expect(await api.change(manual.id, { rules: { audio: true } })).toEqual([400, { error: 'invalid' }])
  })

  it('refuses a name already used, and a body that isn’t one of the documented ones', async () => {
    const { api } = await writer()
    const shelf = await made(api, { name: 'To read' })
    const other = await made(api, { name: 'Other' })
    expect(await api.create({ name: 'to READ' })).toEqual([409, { error: 'duplicate' }])
    expect(await api.change(other.id, { name: 'To read' })).toEqual([409, { error: 'duplicate' }])
    for (const body of [{}, { name: '' }, { name: 'x'.repeat(41) }, { name: 'A', rules: {} }, { name: 'A', on: true }])
      expect(await api.create(body), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    for (const body of [{}, { intent: 'delete' }, { name: 'A', rules: { audio: true } }])
      expect(await api.change(shelf.id, body), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
  })

  it('documents the bodies it takes', () => {
    expect(apiShelfCreateBodySchema.safeParse({ name: 'A', book: 'pride-and-prejudice' }).success).toBe(true)
    expect(apiShelfCreateBodySchema.safeParse({ name: 'A', rules: { audio: true } }).success).toBe(true)
    expect(apiShelfCreateBodySchema.safeParse({ name: 'A', on: true }).success).toBe(false)
    expect(apiShelfChangeBodySchema.safeParse({ rules: { statuses: ['none'], rating: 4 } }).success).toBe(true)
    expect(apiShelfChangeBodySchema.safeParse({ intent: 'delete' }).success).toBe(false)
  })

  it('answers another reader’s shelf and book, and an id that isn’t one, as 404', async () => {
    const { api } = await writer()
    const other = await writer()
    const theirs = await made(other.api, { name: 'Theirs' })
    const theirBook = privateBookSlug(await readyEbook(raw, other.user.id))
    const mine = await made(api, { name: 'Mine' })
    const missing = [404, { error: 'not_found' }]
    for (const id of [theirs.id, NOWHERE, 'not-an-id']) {
      expect(await api.one(id), id).toEqual(missing)
      expect(await api.change(id, { name: 'Taken' }), id).toEqual(missing)
      expect(await api.put(id, 'pride-and-prejudice'), id).toEqual(missing)
      expect(await api.take(id, 'pride-and-prejudice'), id).toEqual(missing)
      expect(await api.remove(id), id).toEqual(missing)
    }
    for (const book of [theirBook, 'no-such-book', 'Bad Slug']) {
      expect(await api.put(mine.id, book), book).toEqual(missing)
      expect(await api.create({ name: 'New', book: theirBook }), book).toEqual(missing)
    }
    expect(await other.api.one(theirs.id)).toEqual([200, theirs])
  })

  it('refuses a shelf and a book past the most an account may have, saying which and how many', async () => {
    const { api, user } = await writer()
    const shelf = await made(api, { name: 'Full' })
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug)
      select ${shelf.id}, ${user.id}, 'book-' || g from generate_series(1, ${MAX_SHELF_BOOKS_PER_USER}) g`
    const books = [409, { error: 'quota', scope: 'shelf_books', max: MAX_SHELF_BOOKS_PER_USER }]
    expect(await api.put(shelf.id, 'pride-and-prejudice')).toEqual(books)
    expect(await api.create({ name: 'More', book: 'pride-and-prejudice' })).toEqual(books)
    await raw`
      insert into shelves (user_id, name, name_key)
      select ${user.id}, 'Shelf ' || g, 'shelf ' || g from generate_series(2, ${MAX_SHELVES_PER_USER}) g`
    expect(await api.create({ name: 'More' })).toEqual([
      409,
      { error: 'quota', scope: 'shelves', max: MAX_SHELVES_PER_USER },
    ])
  })

  it('lets a read token list, and refuses it each write', async () => {
    const { token, user } = await apiReader('read')
    const api = calls({ bearer: token })
    const [shelf] = await raw<{ id: string }[]>`
      insert into shelves (user_id, name, name_key) values (${user.id}, 'Mine', 'mine') returning id`
    const id = shelf?.id ?? ''
    expect((await api.list())[0]).toBe(200)
    expect((await api.one(id))[0]).toBe(200)
    const refused = [403, { error: 'insufficient_scope' }]
    expect(await api.create({ name: 'New' })).toEqual(refused)
    expect(await api.change(id, { name: 'New' })).toEqual(refused)
    expect(await api.put(id, 'pride-and-prejudice')).toEqual(refused)
    expect(await api.take(id, 'pride-and-prejudice')).toEqual(refused)
    expect(await api.remove(id)).toEqual(refused)
  })

  it('takes the cookie from Folio’s own pages, and refuses it from another origin', async () => {
    const { cookie, api } = await writer()
    const shelf = await made(api, { name: 'Mine' })
    const path = `${SHELVES}/${shelf.id}`
    const body = { name: 'Taken' }
    for (const from of ['https://evil.example', undefined]) {
      const refused = await handleApiShelfChange(send('PATCH', path, { cookie, from, body }), shelf.id)
      expect(refused.status, String(from)).toBe(403)
      expect(await refused.text()).toBe('Forbidden')
    }
    const same = calls({ cookie, from: new URL(send('GET', path).url).origin })
    expect(await same.change(shelf.id, { name: 'Renamed' })).toEqual([200, { ...shelf, name: 'Renamed' }])
  })

  it('paces writes apart from reads: the write over the limit is 429 with Retry-After, before its body is read', async () => {
    const { api, token, user } = await writer()
    await fillPace('api-read', String(user.id), API_READ_LIMIT.max)
    await fillPace('api-write', String(user.id), API_WRITE_LIMIT.max - 1)
    await made(api, { name: 'The last' })
    const request = send('POST', SHELVES, { bearer: token, body: { name: 'One more' } })
    const limited = await handleApiShelfCreate(request)
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
    expect(await parsed(SHELVES, 'post', limited)).toEqual({ error: 'limited', retryAt: expect.any(String) })
    expect(request.bodyUsed).toBe(false)
  })

  it('refuses a body over 2 KB, and one that isn’t JSON', async () => {
    const { token } = await writer()
    const large = await handleApiShelfCreate(send('POST', SHELVES, { bearer: token, body: { name: 'x'.repeat(2048) } }))
    expect(await parsed(SHELVES, 'post', large)).toEqual({ error: 'invalid' })
    expect(large.status).toBe(413)
    const plain = send('POST', SHELVES, { bearer: token })
    expect(await read(await handleApiShelfCreate(plain))).toEqual([415, { error: 'invalid' }])
  })
})
