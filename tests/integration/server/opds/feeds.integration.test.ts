import { afterAll, beforeEach, describe, expect } from 'vitest'
import { resetApiPacing, takeApiRead } from '~/server/api/pacing'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  handleOpdsArticles,
  handleOpdsBooks,
  handleOpdsRoot,
  handleOpdsShelf,
  handleOpdsShelves,
} from '~/server/opds/feeds'
import { createOpdsKey, revokeOpdsKey } from '~/server/opds/keys'
import { hashToken, newOpdsKey, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { OPDS_ACQUISITION, OPDS_NAVIGATION } from '~/shared/opds/atom'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

beforeEach(() => {
  resetApiPacing()
})

const origin = getConfig().appOrigin
const db = () => getDb()

interface Reader {
  id: number
  username: string
  key: string
  keyId: string
}

async function reader(username = 'ada'): Promise<Reader> {
  const user = await testUser(db(), username, null)
  const key = newOpdsKey()
  const made = await createOpdsKey(db(), { userId: user.id, keyHash: hashToken(key), name: 'Kobo' })
  if (made === 'quota') throw new Error('quota')
  return { id: user.id, username, key, keyId: made.id }
}

const basic = (username: string, key: string) => `Basic ${Buffer.from(`${username}:${key}`).toString('base64')}`

function get(path: string, who?: Pick<Reader, 'username' | 'key'>, headers: Record<string, string> = {}): Request {
  return new Request(`${origin}${path}`, {
    headers: { ...(who ? { authorization: basic(who.username, who.key) } : {}), ...headers },
  })
}

/** Each entry's title, in order. */
const titles = (xml: string) => [...xml.matchAll(/<entry>\s*<title>([^<]*)<\/title>/g)].map((m) => m[1])

async function feed(response: Response): Promise<{ status: number; type: string | null; xml: string }> {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  return { status: response.status, type: response.headers.get('content-type'), xml: await response.text() }
}

/** Makes a ready book whose `ready_at` is `daysAgo` days back, so the order is fixed. */
async function book(userId: number, title: string, daysAgo: number, articleUrl: string | null = null) {
  const id = await readyEbook(raw, userId, { title, articleUrl })
  await raw`update user_books set ready_at = now() - make_interval(days => ${daysAgo}) where id = ${id}`
  return id
}

/** Makes a shelf, manual unless it has rules, and answers its id. */
async function shelf(userId: number, name: string, rules: object | null = null): Promise<string> {
  const [row] = await raw<{ id: string }[]>`
    insert into shelves (user_id, name, name_key, rules)
    values (${userId}, ${name}, ${name.toLowerCase()}, ${rules === null ? null : raw.json(rules as never)}) returning id`
  return row?.id as string
}

describe('signing in to /opds', () => {
  it('answers 401 with a Basic challenge and no detail without a header, or with a bad one', async () => {
    const ada = await reader()
    for (const request of [
      get('/opds'),
      get('/opds', undefined, { authorization: 'Basic !!!' }),
      get('/opds', undefined, { authorization: `Bearer ${ada.key}` }),
      get('/opds', { username: 'ada', key: newOpdsKey() }),
      get('/opds', { username: 'bob', key: ada.key }),
    ]) {
      const response = await handleOpdsRoot(request)
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Basic realm="Folio", charset="UTF-8"')
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(await response.text()).toBe('Sign in with your username and an e-reader key from your account page.')
    }
  })

  it('lets the key’s owner in, whatever the case of the username', async () => {
    const ada = await reader()
    expect((await handleOpdsRoot(get('/opds', ada))).status).toBe(200)
    expect((await handleOpdsRoot(get('/opds', { username: ' ADA ', key: ada.key }))).status).toBe(200)
  })

  it('answers 401 once the key is revoked or the password changes', async () => {
    const ada = await reader()
    await revokeOpdsKey(db(), ada.id, ada.keyId)
    expect((await handleOpdsRoot(get('/opds', ada))).status).toBe(401)
    const bob = await reader('bob')
    const { endUserAccess } = await import('~/server/access-tokens/store')
    await endUserAccess(db(), bob.id, { via: 'password change' })
    expect((await handleOpdsRoot(get('/opds', bob))).status).toBe(401)
  })

  it('doesn’t take the session cookie', async () => {
    const ada = await reader()
    const token = newSessionToken()
    await createSession(db(), { tokenHash: hashToken(token), userId: ada.id, ip: null, userAgent: 'test' })
    const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
    const response = await handleOpdsRoot(get('/opds', undefined, { cookie: `${cookieName}=${token}` }))
    expect(response.status).toBe(401)
  })

  it('shares the API’s 600 reads an hour, answering 429 with Retry-After past them', async () => {
    const ada = await reader()
    for (let i = 0; i < 599; i++) takeApiRead(ada.id)
    expect((await handleOpdsRoot(get('/opds', ada))).status).toBe(200)
    const response = await handleOpdsBooks(get('/opds/books', ada))
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(takeApiRead(ada.id)).not.toBeNull()
  })
})

describe('the feeds', () => {
  it('/opds leads to Books, Articles and Shelves, each with its count', async () => {
    const ada = await reader()
    await book(ada.id, 'One', 2)
    await book(ada.id, 'Two', 1)
    await book(ada.id, 'Saved', 1, 'https://example.org/a')
    await readyAudiobook(raw, ada.id)
    const { status, type, xml } = await feed(await handleOpdsRoot(get('/opds', ada)))
    expect([status, type]).toEqual([200, OPDS_NAVIGATION])
    expect(titles(xml)).toEqual(['Books', 'Articles', 'Shelves'])
    expect(xml).toContain('<content type="text">2 books</content>')
    expect(xml).toContain('<content type="text">1 article</content>')
    expect(xml).toContain('<content type="text">0 shelves</content>')
    expect(xml).toContain(`href="${origin}/opds/books" type="${OPDS_ACQUISITION}"`)
    expect(xml).toContain(`href="${origin}/opds/shelves" type="${OPDS_NAVIGATION}"`)
  })

  it('/opds/books lists only the key owner’s ready text books, newest first, never an audiobook', async () => {
    const ada = await reader()
    const bob = await reader('bob')
    const older = await book(ada.id, 'Older', 3)
    await book(ada.id, 'Newer', 1)
    await book(ada.id, 'An article', 0, 'https://example.org/a')
    await readyEbook(raw, ada.id, { title: 'Uploading', uploading: true })
    await readyAudiobook(raw, ada.id)
    await book(bob.id, 'Bob’s', 0)
    await raw`update user_books set publisher = 'T. Egerton', published_year = 1813 where id = ${older}`
    const { status, type, xml } = await feed(await handleOpdsBooks(get('/opds/books', ada)))
    expect([status, type]).toEqual([200, OPDS_ACQUISITION])
    expect(titles(xml)).toEqual(['Newer', 'Older'])
    expect(xml).toContain(`<id>urn:uuid:${older}</id>`)
    expect(xml).toContain('<dc:publisher>T. Egerton</dc:publisher>')
    expect(xml).toContain(`href="${origin}/opds/books/${older}.epub" type="application/epub+zip"`)
    expect(xml).toContain(`href="${origin}/opds/covers/${older}.png" type="image/png"`)
    expect(xml).toContain(`href="${origin}/account/books/${older}" type="text/html"`)
    expect(xml).toContain(`rel="up" href="${origin}/opds"`)
  })

  it('names a stored cover by its own type, and a generated one as .png', async () => {
    const ada = await reader()
    const jpeg = await book(ada.id, 'Jpeg', 1)
    await raw`
      insert into user_book_covers (book_id, media_type, bytes, width, height, source, sha256)
      values (${jpeg}, 'image/jpeg', ${Buffer.from('jpeg')}, 600, 900, 'upload', ${'c'.repeat(64)})`
    const { xml } = await feed(await handleOpdsBooks(get('/opds/books', ada)))
    expect(xml).toContain(`href="${origin}/opds/covers/${jpeg}.jpg" type="image/jpeg"`)
  })

  it('/opds/articles lists the saved articles, archived too, in pages of 50', async () => {
    const ada = await reader()
    const bob = await reader('bob')
    for (let i = 0; i < 51; i++) await book(ada.id, `Article ${i}`, i, `https://example.org/${i}`)
    await raw`update user_books set archived_at = now() where title = 'Article 3'`
    await book(bob.id, 'Bob’s article', 0, 'https://example.org/bob')
    await book(ada.id, 'A book', 0)
    const first = await feed(await handleOpdsArticles(get('/opds/articles', ada)))
    expect([first.status, first.type]).toEqual([200, OPDS_ACQUISITION])
    expect(titles(first.xml)).toEqual(Array.from({ length: 50 }, (_, i) => `Article ${i}`))
    expect(first.xml).toContain(`rel="next" href="${origin}/opds/articles?page=2"`)
    const second = await feed(await handleOpdsArticles(get('/opds/articles?page=2', ada)))
    expect(titles(second.xml)).toEqual(['Article 50'])
    expect(second.xml).toContain(`rel="previous" href="${origin}/opds/articles"`)
    for (const page of ['3', '0', 'x'])
      expect((await handleOpdsArticles(get(`/opds/articles?page=${page}`, ada))).status, page).toBe(404)
  })

  it('/opds/shelves lists each shelf by name, with how many of its books are the reader’s own', async () => {
    const ada = await reader()
    const mine = await book(ada.id, 'Mine', 1)
    const article = await book(ada.id, 'Saved', 1, 'https://example.org/a')
    const heard = await readyAudiobook(raw, ada.id)
    const zebra = await shelf(ada.id, 'Zebra')
    const apple = await shelf(ada.id, 'apple')
    for (const shelfId of [zebra, apple])
      await raw`insert into shelf_books (shelf_id, user_id, user_book_id) values (${shelfId}, ${ada.id}, ${mine})`
    await raw`insert into shelf_books (shelf_id, user_id, user_book_id) values (${zebra}, ${ada.id}, ${article})`
    await raw`insert into shelf_books (shelf_id, user_id, user_book_id) values (${zebra}, ${ada.id}, ${heard})`
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug) values (${zebra}, ${ada.id}, 'pride-and-prejudice')`
    const bob = await reader('bob')
    await raw`insert into shelves (user_id, name, name_key) values (${bob.id}, 'Bob’s', 'bob’s')`
    const { status, type, xml } = await feed(await handleOpdsShelves(get('/opds/shelves', ada)))
    expect([status, type]).toEqual([200, OPDS_NAVIGATION])
    expect(titles(xml)).toEqual(['apple', 'Zebra'])
    expect(xml).toContain('<content type="text">1 book</content>')
    expect(xml).toContain('<content type="text">2 books</content>')
    expect(xml).toContain(`href="${origin}/opds/shelves/${zebra}" type="${OPDS_ACQUISITION}"`)
    expect(xml).toContain(`rel="up" href="${origin}/opds"`)
  })

  it('/opds/shelves/<id> lists the shelf’s own text books and articles in its order', async () => {
    const ada = await reader()
    const first = await book(ada.id, 'Added first', 0)
    const second = await book(ada.id, 'Added second', 5, 'https://example.org/a')
    const heard = await readyAudiobook(raw, ada.id)
    const mixed = await shelf(ada.id, 'Mixed')
    const add = (column: 'user_book_id' | 'book_slug', value: string, minutesAgo: number) => raw`
      insert into shelf_books (shelf_id, user_id, ${raw(column)}, added_at)
      values (${mixed}, ${ada.id}, ${value}, now() - make_interval(mins => ${minutesAgo}))`
    await add('user_book_id', first, 30)
    await add('user_book_id', second, 20)
    await add('user_book_id', heard, 10)
    await add('book_slug', 'pride-and-prejudice', 0)
    const { status, type, xml } = await feed(await handleOpdsShelf(get(`/opds/shelves/${mixed}`, ada), mixed))
    expect([status, type]).toEqual([200, OPDS_ACQUISITION])
    expect(titles(xml)).toEqual(['Added second', 'Added first'])
    expect(xml).toContain('<title>Mixed</title>')
    expect(xml).toContain(`rel="up" href="${origin}/opds/shelves"`)
  })

  it('/opds/shelves/<id> fills a smart shelf from its rules, over the reader’s own books', async () => {
    const ada = await reader()
    const finished = await book(ada.id, 'Finished', 2)
    await book(ada.id, 'Unread', 1)
    await book(ada.id, 'Finished article', 0, 'https://example.org/a')
    await raw`
      insert into book_status (user_id, user_book_id, status) values (${ada.id}, ${finished}, 'finished')`
    const smart = await shelf(ada.id, 'Done', { statuses: ['finished'], kind: 'book' })
    const shelves = await feed(await handleOpdsShelves(get('/opds/shelves', ada)))
    expect(shelves.xml).toContain('<content type="text">1 book</content>')
    const { xml } = await feed(await handleOpdsShelf(get(`/opds/shelves/${smart}`, ada), smart))
    expect(titles(xml)).toEqual(['Finished'])
  })

  it('answers 404 for someone else’s shelf, an unknown one and a bad id', async () => {
    const ada = await reader()
    const bob = await reader('bob')
    const bobs = await shelf(bob.id, 'Bob’s')
    for (const id of [bobs, '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f', 'not-an-id']) {
      const response = await handleOpdsShelf(get(`/opds/shelves/${id}`, ada), id)
      expect(response.status, id).toBe(404)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
    }
  })
})
