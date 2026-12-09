import { afterAll, describe, expect } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleQueueChange } from '~/server/listen-queue/actions'
import { listenQueueState } from '~/server/listen-queue/read'
import { addToQueue } from '~/server/listen-queue/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { createShelf } from '~/server/shelves/store'
import { deleteBook } from '~/server/user-books'
import { privateBookSlug, refFor } from '~/shared/content/book-slug'
import type { QueueItem } from '~/shared/listen-queue/contract'
import { MAX_QUEUE } from '~/shared/listen-queue/limits'
import { shelfNameKey } from '~/shared/shelves/shelves'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'

let users = 0
async function signedIn() {
  const user = await testUser(db(), `listener-${++users}`, null)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const request = (cookie: string | null, body: unknown) =>
  new Request(`${origin}/account/listen-queue`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })

async function send(cookie: string | null, body: unknown) {
  const response = await handleQueueChange(request(cookie, body))
  return { status: response.status, body: (await response.json()) as { items?: QueueItem[]; error?: string } }
}

const read = (cookie: string | null) =>
  listenQueueState(new Request(`${origin}/account`, { headers: cookie ? { cookie } : {} }))

const slugsOf = (items: readonly QueueItem[] | undefined) => (items ?? []).map((item) => item.book)

async function manualShelf(userId: number, books: string[]) {
  const made = await createShelf(db(), userId, { name: 'Walk', key: shelfNameKey('Walk') }, null)
  if (typeof made === 'string') throw new Error(made)
  for (const [i, book] of books.entries())
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug, user_book_id, added_at)
      values (${made.id}, ${userId}, ${refFor(book).slug}, ${refFor(book).userBookId},
        now() - make_interval(mins => ${i}))`
  return made.id
}

describe('POST /account/listen-queue', () => {
  it('adds a catalogue book and an article, naming each, and answers the whole queue', async () => {
    const { user, cookie } = await signedIn()
    const article = await readyEbook(raw, user.id, {
      title: 'On walking',
      author: 'Thoreau',
      articleUrl: 'https://example.org/walking',
    })
    const first = await send(cookie, { intent: 'add', books: ['pride-and-prejudice'], at: 'end' })
    expect(first.status).toBe(200)
    const second = await send(cookie, { intent: 'add', books: [privateBookSlug(article)], at: 'next' })
    expect(second.body.items).toEqual([
      {
        book: privateBookSlug(article),
        title: 'On walking',
        author: 'Thoreau',
        kind: 'article',
        href: `/account/books/${article}`,
      },
      {
        book: 'pride-and-prejudice',
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
        kind: 'book',
        href: expect.stringContaining('/pride-and-prejudice'),
      },
    ])
  })

  it('adds a manual shelf’s text books in the shelf’s order, skipping its audiobooks', async () => {
    const { user, cookie } = await signedIn()
    const book = privateBookSlug(await readyEbook(raw, user.id, { title: 'Mine' }))
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    const shelf = await manualShelf(user.id, [book, audio, 'pride-and-prejudice'])
    const added = await send(cookie, { intent: 'add-shelf', shelf, at: 'end' })
    expect([added.status, slugsOf(added.body.items)]).toEqual([200, [book, 'pride-and-prejudice']])
  })

  it('refuses a smart shelf, whose books the library page picks', async () => {
    const { user, cookie } = await signedIn()
    const smart = await createShelf(db(), user.id, { name: 'Done', key: shelfNameKey('Done') }, null, {
      statuses: ['finished'],
    })
    if (typeof smart === 'string') throw new Error(smart)
    const added = await send(cookie, { intent: 'add-shelf', shelf: smart.id, at: 'end' })
    expect([added.status, added.body]).toEqual([400, { error: 'invalid' }])
  })

  it('refuses someone else’s book or shelf, an unknown catalogue book and an audiobook, adding none', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    const theirs = privateBookSlug(await readyEbook(raw, other.user.id))
    const theirShelf = await manualShelf(other.user.id, ['pride-and-prejudice'])
    const audio = privateBookSlug(await readyAudiobook(raw, user.id))
    const unfinished = privateBookSlug(await readyEbook(raw, user.id, { uploading: true }))
    for (const books of [[theirs], ['no-such-book'], [audio], [unfinished], ['pride-and-prejudice', theirs]]) {
      const refused = await send(cookie, { intent: 'add', books, at: 'end' })
      expect([books, refused.status, refused.body]).toEqual([books, 404, { error: 'not_found' }])
    }
    const shelf = await send(cookie, { intent: 'add-shelf', shelf: theirShelf, at: 'end' })
    expect([shelf.status, shelf.body]).toEqual([404, { error: 'not_found' }])
    expect(await read(cookie)).toEqual({ state: 'ready', items: [] })
  })

  it(`answers 409 full past ${MAX_QUEUE}, with the limit`, async () => {
    const { user, cookie } = await signedIn()
    await addToQueue(
      db(),
      user.id,
      Array.from({ length: MAX_QUEUE }, (_, i) => refFor(`book-${i}`)),
      'end',
    )
    const full = await send(cookie, { intent: 'add', books: ['pride-and-prejudice'], at: 'end' })
    expect([full.status, full.body]).toEqual([409, { error: 'full', max: MAX_QUEUE }])
  })

  it('orders, removes and clears', async () => {
    const { user, cookie } = await signedIn()
    const mine = privateBookSlug(await readyEbook(raw, user.id))
    await send(cookie, { intent: 'add', books: ['pride-and-prejudice', 'fixture-code-book', mine], at: 'end' })
    const ordered = await send(cookie, { intent: 'order', books: [mine, 'pride-and-prejudice'] })
    expect(slugsOf(ordered.body.items)).toEqual([mine, 'pride-and-prejudice', 'fixture-code-book'])
    const removed = await send(cookie, { intent: 'remove', book: 'pride-and-prejudice' })
    expect(slugsOf(removed.body.items)).toEqual([mine, 'fixture-code-book'])
    const cleared = await send(cookie, { intent: 'clear' })
    expect([cleared.status, cleared.body]).toEqual([200, { items: [] }])
  })

  it('refuses a signed-out visitor and a malformed change', async () => {
    const { cookie } = await signedIn()
    expect((await send(null, { intent: 'clear' })).status).toBe(401)
    expect(await send(cookie, { intent: 'add', books: [], at: 'end' })).toEqual({
      status: 400,
      body: { error: 'invalid' },
    })
  })
})

describe('the reader’s queue', () => {
  it('lists the queue in order, leaving out a book deleted or gone from the catalogue', async () => {
    const { user, cookie } = await signedIn()
    const kept = await readyEbook(raw, user.id, { title: 'Kept', author: 'Ada' })
    const gone = await readyEbook(raw, user.id, { title: 'Gone' })
    await addToQueue(
      db(),
      user.id,
      [privateRef(gone), refFor('no-longer-in-the-catalogue'), privateRef(kept), refFor('pride-and-prejudice')],
      'end',
    )
    await deleteBook(db(), user.id, gone)
    const state = await read(cookie)
    expect(state.state).toBe('ready')
    expect(state.state === 'ready' && slugsOf(state.items)).toEqual([privateBookSlug(kept), 'pride-and-prejudice'])
    expect(state.state === 'ready' && state.items[0]).toEqual({
      book: privateBookSlug(kept),
      title: 'Kept',
      author: 'Ada',
      kind: 'book',
      href: `/account/books/${kept}`,
    })
  })

  it('is signed_out without a session', async () => {
    expect(await read(null)).toEqual({ state: 'signed_out' })
  })
})
