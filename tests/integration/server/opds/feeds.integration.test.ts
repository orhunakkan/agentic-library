import { afterAll, beforeEach, describe, expect } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  handleOpdsArticles,
  handleOpdsBooks,
  handleOpdsRoot,
  handleOpdsShelf,
  handleOpdsShelves,
} from '~/server/opds/feeds'
import { handleOpdsCover, handleOpdsDownload } from '~/server/opds/files'
import { createOpdsKey, revokeOpdsKey } from '~/server/opds/keys'
import { takePace } from '~/server/pace'
import { BOOK_DOWNLOAD_LIMIT } from '~/server/rate-limit'
import { hashToken, newOpdsKey, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { readEpub } from '~/shared/import/epub'
import { sniffImage } from '~/shared/import/image'
import { OPDS_ACQUISITION, OPDS_NAVIGATION } from '~/shared/opds/atom'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { fillPace } from '../../../support/server/pace'
import { spend } from '../../../support/server/quota'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

beforeEach(() => {})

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
    await fillPace('api-read', String(ada.id), 599)
    expect((await handleOpdsRoot(get('/opds', ada))).status).toBe(200)
    const response = await handleOpdsBooks(get('/opds/books', ada))
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await takePace(getDb(), 'api-read', String(ada.id))).not.toBeNull()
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

  it('/opds/shelves/<id> fills a smart shelf by rating, and its audiobook rule matches no text book', async () => {
    const ada = await reader()
    const loved = await book(ada.id, 'Loved', 2)
    const liked = await book(ada.id, 'Liked', 1)
    await raw`insert into book_ratings (user_id, user_book_id, stars) values (${ada.id}, ${loved}, 5), (${ada.id}, ${liked}, 3)`
    const best = await shelf(ada.id, 'Best', { rating: 4 })
    const heard = await shelf(ada.id, 'Heard', { audio: true })
    const ratedFeed = await feed(await handleOpdsShelf(get(`/opds/shelves/${best}`, ada), best))
    expect(titles(ratedFeed.xml)).toEqual(['Loved'])
    const audioFeed = await feed(await handleOpdsShelf(get(`/opds/shelves/${heard}`, ada), heard))
    expect(titles(audioFeed.xml)).toEqual([])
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

describe('downloads and covers', () => {
  const download = (who: Reader, file: string) => handleOpdsDownload(get(`/opds/books/${file}`, who), file)
  const cover = (who: Reader, file: string) => handleOpdsCover(get(`/opds/covers/${file}`, who), file)

  it('/opds/books/<id>.epub answers the book as an EPUB that opens and matches it', async () => {
    const ada = await reader()
    const id = await readyEbook(raw, ada.id, { title: 'Field Notes', chapters: ['Morning', 'Noon'] })
    const response = await download(ada, `${id}.epub`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/epub+zip')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="field-notes.epub"')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const book = await readEpub(new Uint8Array(await response.arrayBuffer()))
    expect(book).toMatchObject({ title: 'Field Notes', author: 'Ada', language: 'en' })
    const [event] = await raw<{ detail: object }[]>`select detail from audit_events where event = 'book.downloaded'`
    expect(event?.detail).toMatchObject({ book: id, via: 'opds' })
  })

  it('takes one book-download each, sharing the 30 an hour with the account page', async () => {
    const ada = await reader()
    const id = await readyEbook(raw, ada.id)
    await spend(getDb(), ada.id, 'book-download', BOOK_DOWNLOAD_LIMIT.max - 1)
    expect((await download(ada, `${id}.epub`)).status).toBe(200)
    const limited = await download(ada, `${id}.epub`)
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(limited.headers.get('cache-control')).toBe('private, no-store')
    expect(await limited.text()).toBe('You’ve downloaded 30 books in the last hour. Try again later.')
  })

  it('is a 404 for someone else’s book, an audiobook, an unknown id and a bad name, spending nothing', async () => {
    const ada = await reader()
    const bob = await reader('bob')
    const bobs = await readyEbook(raw, bob.id)
    const heard = await readyAudiobook(raw, ada.id)
    const mine = await readyEbook(raw, ada.id)
    for (const file of [
      `${bobs}.epub`,
      `${heard}.epub`,
      '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f.epub',
      `${mine}.pdf`,
      `${mine}`,
      'nope.epub',
    ]) {
      const response = await download(ada, file)
      expect(response.status, file).toBe(404)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
    }
    expect(await raw`select 1 from audit_events where event = 'book.downloaded'`).toHaveLength(0)
  })

  it('a download needs the e-reader key', async () => {
    const ada = await reader()
    const id = await readyEbook(raw, ada.id)
    const response = await handleOpdsDownload(get(`/opds/books/${id}.epub`), `${id}.epub`)
    expect(response.status).toBe(401)
  })

  it('/opds/covers/<id>.jpg answers a stored cover with its own type', async () => {
    const ada = await reader()
    const id = await readyEbook(raw, ada.id)
    await raw`
      insert into user_book_covers (book_id, media_type, bytes, width, height, source, sha256)
      values (${id}, 'image/jpeg', ${Buffer.from('jpeg-bytes')}, 600, 900, 'upload', ${'c'.repeat(64)})`
    const response = await cover(ada, `${id}.jpg`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('jpeg-bytes')
  })

  it('/opds/covers/<id>.png draws Folio’s cover for a book with none, as a PNG', async () => {
    const ada = await reader()
    const id = await readyEbook(raw, ada.id, { title: 'Untitled Notes' })
    const response = await cover(ada, `${id}.png`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(sniffImage(new Uint8Array(await response.arrayBuffer()))).toEqual({
      type: 'image/png',
      width: 600,
      height: 900,
    })
  })

  it('a cover is a 404 for someone else’s book, an audiobook and a bad name', async () => {
    const ada = await reader()
    const bob = await reader('bob')
    const bobs = await readyEbook(raw, bob.id)
    const heard = await readyAudiobook(raw, ada.id)
    const mine = await readyEbook(raw, ada.id)
    for (const file of [`${bobs}.png`, `${heard}.png`, `${mine}.gif`, `${mine}`, 'nope.png'])
      expect((await cover(ada, file)).status, file).toBe(404)
  })
})
