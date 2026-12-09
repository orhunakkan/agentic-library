import { afterAll, beforeEach, describe, expect } from 'vitest'
import { articlesState } from '~/server/articles/actions'
import { pictureAllowed, resetPending } from '~/server/articles/pending'
import { handleChapter, handleFinish, handleNewBook } from '~/server/book-actions'
import { type Config, getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleMailDiscard, handleMailFile, handleMailOpen, myBooksMail } from '~/server/mail-in/actions'
import { makeAddress } from '~/server/mail-in/address'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { listArticles } from '~/server/user-books'
import { origin } from '../../../support/server/api'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const config = getConfig() as { -readonly [K in keyof Config]: Config[K] }
const cookieName = config.cookieSecure ? '__Host-session' : 'session'
const NEWSLETTER = `<h1>On slow reading</h1><p>Read a page a day.</p>
<img src="https://weekly.example/p.png"><img src="/relative.png"><img src="cid:logo@weekly">`
let users = 0

async function signedIn() {
  const user = await testUser(getDb(), `reader-${++users}`, null)
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { userId: user.id, cookie: `${cookieName}=${token}` }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })

async function waiting(
  userId: number,
  item: { messageId?: string; kind?: 'newsletter' | 'file'; receivedAt?: string } = {},
): Promise<string> {
  const { messageId = 'issue-42@weekly.example', kind = 'newsletter', receivedAt = '2026-12-09T09:00:00Z' } = item
  const [row] = await raw<[{ id: string }]>`
    insert into mail_items (user_id, message_id, kind, subject, sender_name, sender_address, html, file_name, file,
      bytes, received_at)
    values (${userId}, ${messageId}, ${kind}, 'Issue 42', 'The Weekly Read', 'editor@weekly.example',
      ${kind === 'newsletter' ? NEWSLETTER : null}, ${kind === 'file' ? 'book.epub' : null},
      ${kind === 'file' ? Buffer.from('PK book') : null}, 7, ${receivedAt})
    returning id`
  return row.id
}

const itemIds = async (userId: number) =>
  (await raw<{ id: string }[]>`select id from mail_items where user_id = ${userId} order by received_at`).map(
    (row) => row.id,
  )

afterAll(async () => {
  config.mailIn = null
  await closeDb()
})
beforeEach(() => {
  resetPending()
  config.mailIn = { domain: 'in.folio.test', secret: Buffer.from('a-mail-route-secret-of-at-least-32-characters') }
})

describe('POST /account/mail/open', () => {
  it('answers the newsletter as a fetched page at its mid: address, holding only its absolute pictures', async () => {
    const { userId, cookie } = await signedIn()
    const id = await waiting(userId)
    const response = await handleMailOpen(post('/account/mail/open', cookie, { id }))
    expect(response.status).toBe(200)
    const body = (await response.json()) as Record<string, unknown>
    expect(body).toMatchObject({
      finalUrl: 'mid:issue-42@weekly.example',
      html: NEWSLETTER,
      subject: 'Issue 42',
      sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
    })
    const fetchId = String(body.fetch)
    expect(pictureAllowed(userId, fetchId, 'https://weekly.example/p.png')).toBe(true)
    expect(pictureAllowed(userId, fetchId, 'cid:logo@weekly')).toBe(false)
  })

  it('answers 404 for another reader’s item, a file, or an id that isn’t one', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const bobs = await waiting(bob.userId)
    const file = await waiting(ada.userId, { kind: 'file', messageId: 'file@example.com' })
    for (const id of [bobs, file, '00000000-0000-4000-8000-000000000000'])
      expect((await handleMailOpen(post('/account/mail/open', ada.cookie, { id }))).status).toBe(404)
    expect((await handleMailOpen(post('/account/mail/open', ada.cookie, { id: 'nope' }))).status).toBe(400)
  })

  it('answers 401 signed out', async () => {
    const { userId } = await signedIn()
    const id = await waiting(userId)
    expect((await handleMailOpen(post('/account/mail/open', null, { id }))).status).toBe(401)
  })

  it('saves through the article save endpoints, and the saved newsletter leaves the waiting list', async () => {
    const { userId, cookie } = await signedIn()
    const id = await waiting(userId)
    const other = await waiting(userId, { messageId: 'issue-43@weekly.example', receivedAt: '2026-12-09T10:00:00Z' })
    const opened = (await (await handleMailOpen(post('/account/mail/open', cookie, { id }))).json()) as {
      fetch: string
    }
    const meta = { title: 'Issue 42', author: 'The Weekly Read', language: 'en', chapterCount: 1 }
    const started = await handleNewBook(post('/account/books/new', cookie, { ...meta, article: opened.fetch }))
    expect(started.status).toBe(201)
    const { id: bookId } = (await started.json()) as { id: string }
    const chapter = { title: 'Issue 42', blocks: [{ type: 'paragraph', runs: [{ text: 'Read a page a day.' }] }] }
    expect(
      (await handleChapter(post(`/account/books/${bookId}/chapters/0`, cookie, chapter), bookId, '0')).status,
    ).toBe(200)
    expect((await handleFinish(post(`/account/books/${bookId}/finish`, cookie, {}), bookId)).status).toBe(200)
    expect(await listArticles(getDb(), userId)).toMatchObject([{ id: bookId, url: 'mid:issue-42@weekly.example' }])
    expect(await itemIds(userId)).toEqual([other])
    const again = await handleMailOpen(post('/account/mail/open', cookie, { id: other }))
    expect(again.status).toBe(200)
  })

  it('keeps one article when two devices open and save the same newsletter at once', async () => {
    const { userId, cookie } = await signedIn()
    const id = await waiting(userId)
    const meta = { title: 'Issue 42', author: 'The Weekly Read', language: 'en', chapterCount: 1 }
    const chapter = { title: 'Issue 42', blocks: [{ type: 'paragraph', runs: [{ text: 'Read a page a day.' }] }] }
    /** Each device opens the newsletter and starts its book before either finishes. */
    const started: string[] = []
    for (let device = 0; device < 2; device++) {
      const opened = (await (await handleMailOpen(post('/account/mail/open', cookie, { id }))).json()) as {
        fetch: string
      }
      const start = await handleNewBook(post('/account/books/new', cookie, { ...meta, article: opened.fetch }))
      expect(start.status).toBe(201)
      const { id: bookId } = (await start.json()) as { id: string }
      await handleChapter(post(`/account/books/${bookId}/chapters/0`, cookie, chapter), bookId, '0')
      started.push(bookId)
    }
    const [first, second] = started as [string, string]
    expect((await handleFinish(post(`/account/books/${first}/finish`, cookie, {}), first)).status).toBe(200)
    const late = await handleFinish(post(`/account/books/${second}/finish`, cookie, {}), second)
    expect(late.status).toBe(409)
    expect(await late.json()).toEqual({ error: 'exists', id: first })
    expect((await listArticles(getDb(), userId)).map((article) => article.id)).toEqual([first])
    const [{ count }] = await raw<[{ count: number }]>`
      select count(*)::int as count from user_books where user_id = ${userId}`
    expect(count).toBe(1)
  })

  it('answers 409 exists for a newsletter already saved, so another device discards it', async () => {
    const { userId, cookie } = await signedIn()
    await raw`
      insert into user_books (user_id, title, author, language, chapter_count, html_bytes, status, ready_at, article_url)
      values (${userId}, 'Issue 42', 'Weekly', 'en', 1, 10, 'ready', now(), 'mid:issue-42@weekly.example')`
    const id = await waiting(userId)
    const response = await handleMailOpen(post('/account/mail/open', cookie, { id }))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'exists' })
  })
})

describe('items past 30 days', () => {
  it('are no longer opened or fetched, though the sweep hasn’t run yet', async () => {
    const { userId, cookie } = await signedIn()
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString()
    const newsletter = await waiting(userId, { receivedAt: old })
    const file = await waiting(userId, { kind: 'file', messageId: 'f@x', receivedAt: old })
    expect((await handleMailOpen(post('/account/mail/open', cookie, { id: newsletter }))).status).toBe(404)
    expect((await handleMailFile(post('/account/mail/file', cookie, { id: file }))).status).toBe(404)
  })
})

describe('POST /account/mail/discard', () => {
  it('deletes the reader’s item, and only theirs', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const adas = await waiting(ada.userId)
    const bobs = await waiting(bob.userId)
    expect((await handleMailDiscard(post('/account/mail/discard', ada.cookie, { id: bobs }))).status).toBe(404)
    expect(await itemIds(bob.userId)).toEqual([bobs])
    expect((await handleMailDiscard(post('/account/mail/discard', ada.cookie, { id: adas }))).status).toBe(200)
    expect(await itemIds(ada.userId)).toEqual([])
    expect((await handleMailDiscard(post('/account/mail/discard', ada.cookie, { id: adas }))).status).toBe(404)
  })
})

describe('the Articles page’s waiting newsletters', () => {
  it('lists the newsletters oldest first, without files, after sweeping those past 30 days', async () => {
    const { userId, cookie } = await signedIn()
    const later = await waiting(userId, { messageId: 'b@x', receivedAt: new Date(Date.now() - 60_000).toISOString() })
    const earlier = await waiting(userId, {
      messageId: 'a@x',
      receivedAt: new Date(Date.now() - 120_000).toISOString(),
    })
    await waiting(userId, { messageId: 'f@x', kind: 'file', receivedAt: new Date().toISOString() })
    await waiting(userId, { messageId: 'old@x', receivedAt: new Date(Date.now() - 31 * 86_400_000).toISOString() })
    const state = await articlesState(new Request(`${origin}/account/articles`, { headers: { cookie } }))
    if (state.state !== 'ready') throw new Error('not ready')
    expect(state.mailWaiting.map((item) => item.id)).toEqual([earlier, later])
    expect(state.mailWaiting[0]).toEqual({
      id: earlier,
      kind: 'newsletter',
      subject: 'Issue 42',
      sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
      receivedAt: expect.any(String),
      bytes: 7,
      fileName: null,
    })
    expect(await itemIds(userId)).toHaveLength(3)
  })
})

describe('POST /account/mail/file', () => {
  it('answers the reader’s waiting file, named, never stored by the browser’s cache', async () => {
    const { userId, cookie } = await signedIn()
    await raw`
      insert into mail_items (user_id, message_id, kind, subject, file_name, file, bytes)
      values (${userId}, 'f@x', 'file', 'A book', 'Dürer & co.epub', ${Buffer.from('PK book')}, 7)`
    const [{ id }] = await raw<[{ id: string }]>`select id from mail_items where user_id = ${userId}`
    const response = await handleMailFile(post('/account/mail/file', cookie, { id }))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(decodeURIComponent(response.headers.get('x-folio-name') ?? '')).toBe('Dürer & co.epub')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('PK book')
  })

  it('answers 404 for another reader’s file or a newsletter', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const bobs = await waiting(bob.userId, { kind: 'file', messageId: 'f@x' })
    const newsletter = await waiting(ada.userId)
    for (const id of [bobs, newsletter])
      expect((await handleMailFile(post('/account/mail/file', ada.cookie, { id }))).status).toBe(404)
  })
})

describe('My books’ waiting files', () => {
  it('lists the files oldest first, without newsletters, and offers no address while there are some', async () => {
    const { userId } = await signedIn()
    const later = await waiting(userId, {
      kind: 'file',
      messageId: 'b@x',
      receivedAt: new Date(Date.now() - 60_000).toISOString(),
    })
    const earlier = await waiting(userId, {
      kind: 'file',
      messageId: 'a@x',
      receivedAt: new Date(Date.now() - 120_000).toISOString(),
    })
    await waiting(userId, { messageId: 'n@x', receivedAt: new Date().toISOString() })
    const mail = await myBooksMail(getDb(), userId)
    expect(mail.mailFiles.map((item) => item.id)).toEqual([earlier, later])
    expect(mail.mailFiles[0]).toMatchObject({ kind: 'file', fileName: 'book.epub' })
    expect(mail.mailOffer).toBe(false)
  })

  it('offers an address only with email to Folio on, none made and nothing waiting', async () => {
    const { userId } = await signedIn()
    expect((await myBooksMail(getDb(), userId)).mailOffer).toBe(true)
    await makeAddress(getDb(), userId, null)
    expect((await myBooksMail(getDb(), userId)).mailOffer).toBe(false)
    const other = await signedIn()
    config.mailIn = null
    expect(await myBooksMail(getDb(), other.userId)).toEqual({ mailFiles: [], mailOffer: false })
  })
})
