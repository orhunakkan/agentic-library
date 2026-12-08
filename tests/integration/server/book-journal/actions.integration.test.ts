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

import { handleEntryChange, handleEntryCreate } from '~/server/book-journal/actions'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const NOW = new Date('2026-12-07T12:00:00Z')

let users = 0
async function signedIn(zone: string | null = null) {
  const user = await testUser(db(), `journal-${++users}`, null)
  if (zone) await raw`update users set time_zone = ${zone} where id = ${user.id}`
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const create = (cookie: string | null, body: unknown) =>
  handleEntryCreate(post('/account/journal/entries', cookie, body), NOW)
const change = (cookie: string | null, id: string, body: unknown) =>
  handleEntryChange(post(`/account/journal/entries/${id}`, cookie, body), id, NOW)

const answer = async (response: Response) => [response.status, await response.json()]

describe('POST /account/journal/entries', () => {
  it('adds an entry for today in the reader’s zone when no day is given', async () => {
    const { cookie } = await signedIn('Pacific/Kiritimati')
    expect(await answer(await create(cookie, { book: 'the-prophet', text: 'Day one' }))).toEqual([
      201,
      {
        entry: {
          id: expect.any(String),
          book: 'the-prophet',
          day: '2026-12-08',
          text: 'Day one',
          source: 'mine',
          question: null,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        },
      },
    ])
  })

  it('takes today in UTC when the reader’s zone isn’t known, and the day given when there is one', async () => {
    const { cookie } = await signedIn()
    const [, today] = await answer(await create(cookie, { book: 'the-prophet', text: 'Today' }))
    expect(today.entry.day).toBe('2026-12-07')
    const [, earlier] = await answer(
      await create(cookie, { book: 'the-prophet', text: 'Back then', day: '2025-03-01' }),
    )
    expect(earlier.entry.day).toBe('2025-03-01')
  })

  it('keeps an answer from Ask with its question, in a private book and an audiobook', async () => {
    const { user, cookie } = await signedIn()
    for (const id of [await readyEbook(raw, user.id), await readyAudiobook(raw, user.id)]) {
      const book = privateBookSlug(id)
      const [status, body] = await answer(
        await create(cookie, { book, text: 'The answer', source: 'ask', question: 'Who speaks?' }),
      )
      expect([status, body.entry]).toEqual([
        201,
        expect.objectContaining({ book, source: 'ask', question: 'Who speaks?' }),
      ])
    }
  })

  it('answers not_found for a book the reader can’t open: another reader’s, one not ready, or no such book', async () => {
    const owner = await signedIn()
    const { cookie } = await signedIn()
    const theirs = privateBookSlug(await readyEbook(raw, owner.user.id))
    const mine = await signedIn()
    const uploading = privateBookSlug(await readyEbook(raw, mine.user.id, { uploading: true }))
    expect(await answer(await create(cookie, { book: theirs, text: 'Hi' }))).toEqual([404, { error: 'not_found' }])
    expect(await answer(await create(mine.cookie, { book: uploading, text: 'Hi' }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await answer(await create(cookie, { book: 'no-such-book', text: 'Hi' }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await raw`select 1 from journal_entries`).toHaveLength(0)
  })

  it('refuses a bad body, signed out, and past the caps', async () => {
    const { user, cookie } = await signedIn()
    expect(await answer(await create(cookie, { book: 'the-prophet', text: '' }))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await create(cookie, '{not json'))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await create(null, { book: 'the-prophet', text: 'Hi' }))).toEqual([
      401,
      { error: 'signed_out' },
    ])
    await raw`
      insert into journal_entries (user_id, book_slug, day, body)
      select ${user.id}, 'the-prophet', '2026-12-01', 'entry ' || g from generate_series(1, ${MAX_ENTRIES_PER_BOOK}) g`
    expect(await answer(await create(cookie, { book: 'the-prophet', text: 'Hi' }))).toEqual([
      409,
      { error: 'quota', scope: 'book', max: MAX_ENTRIES_PER_BOOK },
    ])
    await raw`
      insert into journal_entries (user_id, book_slug, day, body)
      select ${user.id}, 'book-' || (g / ${MAX_ENTRIES_PER_BOOK}), '2026-12-01', 'entry ' || g
      from generate_series(1, ${MAX_ENTRIES_PER_USER - MAX_ENTRIES_PER_BOOK}) g`
    expect(await answer(await create(cookie, { book: 'pride-and-prejudice', text: 'Hi' }))).toEqual([
      409,
      { error: 'quota', scope: 'user', max: MAX_ENTRIES_PER_USER },
    ])
  })

  it('answers failed when the database fails, logged', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(await answer(await create(cookie, { book: 'the-prophet', text: 'Hi' }))).toEqual([
        500,
        { error: 'failed' },
      ])
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[journal entry create\] /),
      ])
    } finally {
      errors.mockRestore()
    }
  })
})

describe('POST /account/journal/entries/<id>', () => {
  async function withEntry() {
    const reader = await signedIn()
    const [, body] = await answer(
      await create(reader.cookie, { book: 'the-prophet', text: 'Before', day: '2026-12-01' }),
    )
    return { ...reader, id: body.entry.id as string }
  }

  it('changes an entry’s day and text', async () => {
    const { cookie, id } = await withEntry()
    expect(await answer(await change(cookie, id, { day: '2026-11-30', text: 'After' }))).toEqual([
      200,
      { entry: expect.objectContaining({ id, book: 'the-prophet', day: '2026-11-30', text: 'After' }) },
    ])
  })

  it('deletes an entry, and a second delete is not_found', async () => {
    const { cookie, id } = await withEntry()
    expect(await answer(await change(cookie, id, { delete: true }))).toEqual([200, { deleted: true }])
    expect(await answer(await change(cookie, id, { delete: true }))).toEqual([404, { error: 'not_found' }])
  })

  it('answers not_found for another reader’s entry and leaves it alone', async () => {
    const { id } = await withEntry()
    const other = await signedIn()
    expect(await answer(await change(other.cookie, id, { text: 'Mine now' }))).toEqual([404, { error: 'not_found' }])
    expect(await answer(await change(other.cookie, id, { delete: true }))).toEqual([404, { error: 'not_found' }])
    expect(await raw`select body from journal_entries`).toEqual([{ body: 'Before' }])
  })

  it('answers not_found for an id that isn’t a UUID, and invalid for a bad change', async () => {
    const { cookie, id } = await withEntry()
    expect(await answer(await change(cookie, 'nope', { text: 'Hi' }))).toEqual([404, { error: 'not_found' }])
    expect(await answer(await change(cookie, id, { day: '2026-12-25' }))).toEqual([400, { error: 'invalid' }])
  })
})
