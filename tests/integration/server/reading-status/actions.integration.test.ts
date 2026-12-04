import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { handleReadingStatus } from '~/server/reading-status/actions'
import { statusState } from '~/server/reading-status/read'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE = 'pride-and-prejudice'

let users = 0
async function signedIn() {
  const user = await testUser(db(), `status-reader-${++users}`, null)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const post = (cookie: string | null, body: unknown) =>
  handleReadingStatus(
    new Request(`${origin}/account/reading-status`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
const answer = async (response: Response) => [response.status, (await response.json()) as object]
const get = (cookie: string | null) => new Request(`${origin}/`, { headers: cookie ? { cookie } : {} })

const NONE = { status: null, reads: 0, finishedAt: null, stopped: null }

const readAt = (userId: number, chapter: string | null, page: number, at = 'now()') =>
  raw`
    insert into reading_places (user_id, book_slug, chapter, page, at, device)
    values (${userId}, ${PRIDE}, ${chapter}, ${page}, ${raw.unsafe(at)}, 'Safari on Mac')`

describe('POST /account/reading-status', () => {
  it('refuses a signed-out request and bad bodies, and stores nothing', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await post(null, { book: PRIDE, status: 'reading' }))).toEqual([401, { error: 'signed_out' }])
    for (const body of [
      '{',
      { book: PRIDE },
      { book: PRIDE, status: 'done' },
      { book: PRIDE, intent: 'finish' },
      { book: 'Not A Slug', status: 'reading' },
      'x'.repeat(1100),
    ]) {
      expect(await answer(await post(cookie, body))).toEqual([expect.any(Number), { error: 'invalid' }])
    }
    expect(await raw`select 1 from book_status union all select 1 from book_reads`).toHaveLength(0)
  })

  it('sets each status on a catalogue book and answers it, with the finish and its reads', async () => {
    const { user, cookie } = await signedIn()
    for (const status of ['to_read', 'reading', 'did_not_finish'] as const) {
      expect(await answer(await post(cookie, { book: PRIDE, status }))).toEqual([200, { ...NONE, status }])
    }
    const [status, finished] = await answer(await post(cookie, { book: PRIDE, status: 'finished' }))
    expect(status).toBe(200)
    expect(finished).toEqual({ status: 'finished', reads: 1, finishedAt: expect.any(String), stopped: null })
    expect(await answer(await post(cookie, { book: PRIDE, status: null }))).toEqual([200, NONE])
    expect(await raw`select 1 from book_status where user_id = ${user.id}`).toHaveLength(0)
  })

  it('reads again only from finished, keeping the read, and answers invalid otherwise', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await post(cookie, { book: PRIDE, intent: 'read_again' }))).toEqual([400, { error: 'invalid' }])
    await post(cookie, { book: PRIDE, status: 'finished' })
    const [status, again] = await answer(await post(cookie, { book: PRIDE, intent: 'read_again' }))
    expect([status, again]).toEqual([
      200,
      { status: 'reading', reads: 1, finishedAt: expect.any(String), stopped: null },
    ])
    expect(await answer(await post(cookie, { book: PRIDE, intent: 'read_again' }))).toEqual([400, { error: 'invalid' }])
    const [, twice] = await answer(await post(cookie, { book: PRIDE, status: 'finished' }))
    expect(twice).toMatchObject({ status: 'finished', reads: 2 })
  })

  it('sets a status on the reader’s own book and audiobook, and is a 404 for anyone else’s or none', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const book = privateBookSlug(await readyEbook(raw, ada.user.id))
    const audiobook = privateBookSlug(await readyAudiobook(raw, ada.user.id))
    for (const slug of [book, audiobook]) {
      expect(await answer(await post(ada.cookie, { book: slug, status: 'to_read' }))).toEqual([
        200,
        { ...NONE, status: 'to_read' },
      ])
      expect(await answer(await post(bob.cookie, { book: slug, status: 'finished' }))).toEqual([
        404,
        { error: 'not_found' },
      ])
      expect(await answer(await post(bob.cookie, { book: slug, intent: 'read_again' }))).toEqual([
        404,
        { error: 'not_found' },
      ])
    }
    expect(await answer(await post(ada.cookie, { book: 'no-such-book', status: 'reading' }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await raw`select 1 from book_status where user_id = ${bob.user.id}`).toHaveLength(0)
  })

  it('answers where the reader stopped when they didn’t finish', async () => {
    const { user, cookie } = await signedIn()
    await readAt(user.id, 'chapter-3', 2)
    expect(await answer(await post(cookie, { book: PRIDE, status: 'did_not_finish' }))).toEqual([
      200,
      { ...NONE, status: 'did_not_finish', stopped: { label: 'Ch. 3 · p. 2', href: `/read/${PRIDE}/chapter-3/2` } },
    ])
  })

  it('answers 500 failed when the database fails, logged as reading status', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await answer(await post(cookie, { book: PRIDE, status: 'reading' }))).toEqual([500, { error: 'failed' }])
      const lines = errors.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([expect.stringMatching(/^\[reading status\] /)])
      expect(lines.join('\n')).not.toContain(PRIDE)
    } finally {
      errors.mockRestore()
    }
  })
})

describe('statusState', () => {
  it('is hidden signed out, and unavailable when the database fails', async () => {
    const { cookie } = await signedIn()
    expect(await statusState(get(null), PRIDE)).toEqual({ state: 'hidden' })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await statusState(get(cookie), PRIDE)).toEqual({ state: 'unavailable' })
    } finally {
      errors.mockRestore()
    }
  })

  it('has no status for a book never chosen nor opened, and reading for one with a reading or listening place', async () => {
    const { user, cookie } = await signedIn()
    expect(await statusState(get(cookie), PRIDE)).toEqual({ state: 'ready', ...NONE })
    const audiobook = await readyAudiobook(raw, user.id)
    await raw`
      insert into listening_places (user_id, user_book_id, kind, chapter_index, chapter, page, start_offset, at, device)
      values (${user.id}, ${audiobook}, 'voice', 0, null, 1, 0, now(), 'Safari on Mac')`
    expect(await statusState(get(cookie), privateBookSlug(audiobook))).toEqual({
      state: 'ready',
      ...NONE,
      status: 'reading',
    })
    await readAt(user.id, 'chapter-1', 1)
    expect(await statusState(get(cookie), PRIDE)).toEqual({ state: 'ready', ...NONE, status: 'reading' })
  })

  it('moves to read on to reading once the book is opened after it was chosen', async () => {
    const { user, cookie } = await signedIn()
    await readAt(user.id, 'chapter-1', 1, "now() - interval '1 day'")
    await post(cookie, { book: PRIDE, status: 'to_read' })
    expect(await statusState(get(cookie), PRIDE)).toMatchObject({ status: 'to_read' })
    await raw`update reading_places set at = now() + interval '1 minute' where user_id = ${user.id}`
    expect(await statusState(get(cookie), PRIDE)).toMatchObject({ status: 'reading' })
  })

  it('links the page the reader stopped at, kept as it was when they gave up', async () => {
    const { user, cookie } = await signedIn()
    await readAt(user.id, 'chapter-2', 2)
    await post(cookie, { book: PRIDE, status: 'did_not_finish' })
    await raw`update reading_places set chapter = 'chapter-5', page = 1 where user_id = ${user.id}`
    expect(await statusState(get(cookie), PRIDE)).toEqual({
      state: 'ready',
      ...NONE,
      status: 'did_not_finish',
      stopped: { label: 'Ch. 2 · p. 2', href: `/read/${PRIDE}/chapter-2/2` },
    })
  })

  it('says stopped with no page when the book it was in is gone', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into book_status (user_id, book_slug, status, stopped_chapter, stopped_page)
      values (${user.id}, 'a-book-no-longer-here', 'did_not_finish', 'chapter-2', 4)`
    expect(await statusState(get(cookie), 'a-book-no-longer-here')).toEqual({
      state: 'ready',
      ...NONE,
      status: 'did_not_finish',
    })
  })
})
