import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { sessionCookie, testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { askSetup } from '~/server/ask/setup'
import { handleAskHistorySetting, handleAskThreads } from '~/server/ask-threads/actions'
import { THREAD_TURNS_MAX } from '~/shared/ask/thread'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin

let users = 0
async function signedIn({ keep = true } = {}) {
  const user = await testUser(db(), `asker-${++users}`, null)
  if (keep) await raw`update users set keep_ask_history = true where id = ${user.id}`
  return { user, cookie: await sessionCookie(db(), user.id) }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const threads = (cookie: string | null, book: string, body: unknown) =>
  handleAskThreads(post(`/account/ask-threads/${book}`, cookie, body), book)
const setting = (cookie: string | null, body: unknown) =>
  handleAskHistorySetting(post('/account/ask-history', cookie, body))

const answer = async (response: Response) => [response.status, await response.json()]

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const turn = (i: number) => ({
  role: i % 2 ? 'assistant' : 'user',
  text: i % 2 ? `Answer ${i}` : `Question ${i}?`,
  citations: [],
  at: 1_000 + i,
})
const threadOf = (count = 2) => ({ v: 1, wholeBook: false, turns: Array.from({ length: count }, (_, i) => turn(i)) })

describe('POST /account/ask-threads/<book>', () => {
  it('saves, lists, opens and deletes a conversation', async () => {
    const { cookie } = await signedIn()
    const [status, saved] = await answer(
      await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() }),
    )
    expect([status, saved]).toEqual([200, { updatedAt: expect.any(String) }])
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'list' }))).toEqual([
      200,
      { keep: true, threads: [{ id: idOf(1), title: 'Question 0?', turns: 2, updatedAt: saved.updatedAt }] },
    ])
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'open', id: idOf(1) }))).toEqual([
      200,
      { id: idOf(1), thread: threadOf(), updatedAt: saved.updatedAt },
    ])
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'delete', id: idOf(1) }))).toEqual([
      200,
      { deleted: 1 },
    ])
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'open', id: idOf(1) }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'delete', id: idOf(1) }))).toEqual([
      200,
      { deleted: 0 },
    ])
  })

  it('deletes every conversation about the book, and leaves other books’ alone', async () => {
    const { cookie } = await signedIn()
    await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() })
    await threads(cookie, 'the-prophet', { action: 'save', id: idOf(2), thread: threadOf() })
    await threads(cookie, 'pride-and-prejudice', { action: 'save', id: idOf(3), thread: threadOf() })
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'delete_book' }))).toEqual([200, { deleted: 2 }])
    expect(await raw`select id from ask_threads`).toEqual([{ id: idOf(3) }])
  })

  it('keeps the last 100 turns of a longer thread, and titles it on the server', async () => {
    const { cookie } = await signedIn()
    await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf(THREAD_TURNS_MAX + 4) })
    const [, opened] = await answer(await threads(cookie, 'the-prophet', { action: 'open', id: idOf(1) }))
    expect(opened.thread.turns).toHaveLength(THREAD_TURNS_MAX)
    expect(opened.thread.turns[0].text).toBe('Question 4?')
    expect(await raw`select title, turn_count from ask_threads`).toEqual([{ title: 'Question 4?', turn_count: 100 }])
  })

  it('refuses a malformed thread, an empty one, a bad id and a bad action', async () => {
    const { cookie } = await signedIn()
    for (const body of [
      { action: 'save', id: idOf(1), thread: { v: 2, turns: [turn(0)] } },
      { action: 'save', id: idOf(1), thread: threadOf(0) },
      { action: 'save', id: 'one', thread: threadOf() },
      { action: 'rename', id: idOf(1) },
      '{not json',
    ]) {
      expect(await answer(await threads(cookie, 'the-prophet', body)), JSON.stringify(body)).toEqual([
        400,
        { error: 'invalid' },
      ])
    }
    expect(await raw`select 1 from ask_threads`).toHaveLength(0)
  })

  it('refuses a body over 512 KB', async () => {
    const { cookie } = await signedIn()
    const huge = { ...threadOf(), turns: [{ ...turn(0), text: 'x'.repeat(600 * 1024) }] }
    const [status] = await answer(await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: huge }))
    expect(status).toBe(413)
  })

  it('answers taken for an id another reader holds, and leaves theirs alone', async () => {
    const first = await signedIn()
    const second = await signedIn()
    await threads(first.cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() })
    expect(
      await answer(await threads(second.cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf(4) })),
    ).toEqual([409, { error: 'taken' }])
    expect(await answer(await threads(second.cookie, 'the-prophet', { action: 'open', id: idOf(1) }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await raw`select turn_count from ask_threads`).toEqual([{ turn_count: 2 }])
  })

  it('answers not_found for another reader’s private books, and a book there is no such', async () => {
    const owner = await signedIn()
    const { cookie } = await signedIn()
    const theirs = privateBookSlug(await readyEbook(raw, owner.user.id))
    const audio = privateBookSlug(await readyAudiobook(raw, owner.user.id))
    for (const book of [theirs, audio, 'no-such-book']) {
      for (const body of [{ action: 'list' }, { action: 'save', id: idOf(1), thread: threadOf() }]) {
        expect(await answer(await threads(cookie, book, body)), `${book} ${body.action}`).toEqual([
          404,
          { error: 'not_found' },
        ])
      }
    }
  })

  it('works for the reader’s own private book', async () => {
    const { user, cookie } = await signedIn()
    const book = privateBookSlug(await readyEbook(raw, user.id))
    expect((await threads(cookie, book, { action: 'save', id: idOf(1), thread: threadOf() })).status).toBe(200)
    const [, list] = await answer(await threads(cookie, book, { action: 'list' }))
    expect(list.threads).toHaveLength(1)
  })

  it('keeps, lists and deletes a conversation about an audiobook, with its links to the player', async () => {
    const { user, cookie } = await signedIn()
    const bookId = await readyAudiobook(raw, user.id)
    const book = privateBookSlug(bookId)
    const cited = { pageHref: `/account/books/${bookId}?listen=1&at=0`, label: 'Ch. 1 · 0:00', citedText: 'x' }
    const thread = { v: 1, wholeBook: false, turns: [turn(0), { ...turn(1), citations: [cited] }] }
    expect((await threads(cookie, book, { action: 'save', id: idOf(1), thread })).status).toBe(200)
    expect(await answer(await threads(cookie, book, { action: 'open', id: idOf(1) }))).toMatchObject([200, { thread }])
    expect(await answer(await threads(cookie, book, { action: 'list' }))).toMatchObject([
      200,
      { threads: [{ id: idOf(1) }] },
    ])
    expect(await answer(await threads(cookie, book, { action: 'delete', id: idOf(1) }))).toEqual([200, { deleted: 1 }])
  })

  it('refuses to save while keeping is off, the default for a new account, so nothing is stored', async () => {
    const { cookie } = await signedIn({ keep: false })
    expect(
      await answer(await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() })),
    ).toEqual([409, { error: 'off' }])
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'list' }))).toEqual([
      200,
      { keep: false, threads: [] },
    ])
    expect(await raw`select 1 from ask_threads`).toHaveLength(0)
  })

  it('refuses a signed-out request, and answers failed when the database goes away', async () => {
    expect(await answer(await threads(null, 'the-prophet', { action: 'list' }))).toEqual([401, { error: 'signed_out' }])
    const { cookie } = await signedIn()
    vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
    expect(await answer(await threads(cookie, 'the-prophet', { action: 'list' }))).toEqual([500, { error: 'failed' }])
  })
})

describe('POST /account/ask-history', () => {
  const events = (userId: number) =>
    raw`select event, detail from audit_events where user_id = ${userId} and event = 'ask.history_changed' order by id`

  it('turns keeping on and off, recording each change', async () => {
    const { user, cookie } = await signedIn({ keep: false })
    expect(await answer(await setting(cookie, { keep: true }))).toEqual([200, { keep: true, deleted: 0 }])
    expect(await answer(await setting(cookie, { keep: true }))).toEqual([200, { keep: true, deleted: 0 }])
    expect(await askSetup(post('/', cookie, {}))).toMatchObject({ keepAskHistory: true })
    await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() })
    expect(await answer(await setting(cookie, { keep: false }))).toEqual([200, { keep: false, deleted: 0 }])
    expect(await raw`select 1 from ask_threads`).toHaveLength(1)
    expect(await events(user.id)).toEqual([
      { event: 'ask.history_changed', detail: { from: false, to: true } },
      { event: 'ask.history_changed', detail: { from: true, to: false } },
    ])
  })

  it('deletes every kept conversation when asked to as it turns keeping off', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() })
    await threads(cookie, 'pride-and-prejudice', { action: 'save', id: idOf(2), thread: threadOf() })
    await threads(other.cookie, 'the-prophet', { action: 'save', id: idOf(3), thread: threadOf() })
    expect(await answer(await setting(cookie, { keep: false, deleteKept: true }))).toEqual([
      200,
      { keep: false, deleted: 2 },
    ])
    expect(await raw`select id from ask_threads`).toEqual([{ id: idOf(3) }])
    expect(await events(user.id)).toEqual([
      { event: 'ask.history_changed', detail: { from: true, to: false, deleted: 2 } },
    ])
  })

  it('turns keeping off and deletes in one step, so a save can’t land between them', async () => {
    const { user, cookie } = await signedIn()
    await threads(cookie, 'the-prophet', { action: 'save', id: idOf(1), thread: threadOf() })
    const [turnedOff, saved] = await Promise.all([
      setting(cookie, { keep: false, deleteKept: true }),
      threads(cookie, 'the-prophet', { action: 'save', id: idOf(2), thread: threadOf() }),
    ])
    expect(turnedOff.status).toBe(200)
    const kept = await raw`select id from ask_threads where user_id = ${user.id}`
    /** Either the save went first and was deleted, or it came after and was refused: nothing is left. */
    expect(kept).toEqual([])
    expect([200, 409]).toContain(saved.status)
  })

  it('refuses deleting with keeping on, a bad body, and signed out', async () => {
    const { cookie } = await signedIn()
    for (const body of [{ keep: true, deleteKept: true }, { keep: 'no' }, {}]) {
      expect(await answer(await setting(cookie, body)), JSON.stringify(body)).toEqual([400, { error: 'invalid' }])
    }
    expect(await answer(await setting(null, { keep: true }))).toEqual([401, { error: 'signed_out' }])
  })
})

describe('the Ask setup', () => {
  it('says keeping is off for a new account', async () => {
    const { cookie } = await signedIn({ keep: false })
    expect(await askSetup(post('/', cookie, {}))).toMatchObject({ signedIn: true, keepAskHistory: false })
  })
})
