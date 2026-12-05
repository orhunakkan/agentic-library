import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { it } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})
/** The card's SVG is the unit tests'; here, only what the handler hands it. */
vi.mock('~/server/quote-card/svg', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/quote-card/svg')>()
  return { ...actual, renderQuoteSvg: vi.fn(actual.renderQuoteSvg) }
})

import { type BookRef, refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { createHighlight, type NewHighlight } from '~/server/highlights/store'
import { handleQuoteCard } from '~/server/quote-card/handler'
import { resetQuoteCardPacing, takeQuoteCard } from '~/server/quote-card/pacing'
import { renderQuoteSvg } from '~/server/quote-card/svg'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

/** Each test's database starts afresh, so a reader's id can come back in the next test: their cards must not. */
beforeEach(resetQuoteCardPacing)

let users = 0
const newUser = () => testUser(db(), `quote-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const PRIDE: BookRef = refFor('pride-and-prejudice')

async function signedIn() {
  const user = await newUser()
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

async function privateBook(userId: number, title: string): Promise<BookRef> {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada Lovelace', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Only', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return privateRef(start.id)
}

async function highlight(userId: number, book: BookRef, over: Partial<NewHighlight> = {}): Promise<string> {
  const result = await createHighlight(db(), userId, book, {
    chapter: 'chapter-1',
    page: 1,
    start: 0,
    end: 20,
    exact: 'It is a truth universally acknowledged',
    prefix: '',
    suffix: '',
    color: 'green',
    note: 'My own private thought',
    ...over,
  })
  if (typeof result === 'string') throw new Error(result)
  return result.row.id
}

const get = (cookie: string | null, id: string, query = '') =>
  handleQuoteCard(
    new Request(`${origin}/account/highlights/image/${id}${query}`, { headers: cookie ? { cookie } : {} }),
    id,
  )

describe('handleQuoteCard', () => {
  it('draws the owner’s highlight as a PNG, kept out of every cache', async () => {
    const { user, cookie } = await signedIn()
    const id = await highlight(user.id, PRIDE)
    const response = await get(cookie, id)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-disposition')).toBe('inline; filename="pride-and-prejudice-quote.png"')
    const png = new Uint8Array(await response.arrayBuffer())
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE)
    expect(response.headers.get('content-length')).toBe(String(png.length))
  })

  it('draws the passage, the book’s title and author, and the colour, and never the note', async () => {
    const { user, cookie } = await signedIn()
    const id = await highlight(user.id, PRIDE, { color: 'pink' })
    vi.mocked(renderQuoteSvg).mockClear()
    expect((await get(cookie, id)).status).toBe(200)
    expect(renderQuoteSvg).toHaveBeenCalledExactlyOnceWith({
      text: 'It is a truth universally acknowledged',
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      color: 'pink',
    })
  })

  it('makes it a download with ?download=1', async () => {
    const { user, cookie } = await signedIn()
    const id = await highlight(user.id, PRIDE)
    const response = await get(cookie, id, '?download=1')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="pride-and-prejudice-quote.png"')
  })

  it('draws a private book’s highlight like any other, named for its title', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id, 'Notes on the Analytical Engine')
    const id = await highlight(user.id, book)
    vi.mocked(renderQuoteSvg).mockClear()
    const response = await get(cookie, id)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toBe(
      'inline; filename="notes-on-the-analytical-engine-quote.png"',
    )
    expect(vi.mocked(renderQuoteSvg).mock.calls[0]?.[0]).toMatchObject({
      title: 'Notes on the Analytical Engine',
      author: 'Ada Lovelace',
    })
  })

  it('names the file "quote" when the title has no letters to make a name of, and cuts a long name', async () => {
    const { user, cookie } = await signedIn()
    const plain = await highlight(user.id, await privateBook(user.id, '道德經'))
    expect((await get(cookie, plain)).headers.get('content-disposition')).toBe('inline; filename="quote.png"')
    const long = await highlight(user.id, await privateBook(user.id, `A ${'very '.repeat(20)}long title`))
    const name = /filename="(.+)-quote\.png"/.exec((await get(cookie, long)).headers.get('content-disposition') ?? '')
    expect(name?.[1]).toHaveLength(60)
    expect(name?.[1]).not.toMatch(/-$/)
  })

  it('draws a colour it doesn’t know in the default yellow', async () => {
    const { user, cookie } = await signedIn()
    const id = await highlight(user.id, PRIDE)
    await db()`update highlights set color = 'purple' where id = ${id}`
    vi.mocked(renderQuoteSvg).mockClear()
    await get(cookie, id)
    expect(vi.mocked(renderQuoteSvg).mock.calls[0]?.[0].color).toBe('yellow')
  })

  it('is not found for another reader’s highlight, or an id that isn’t one', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const id = await highlight(alice.user.id, PRIDE)
    const response = await get(bob.cookie, id)
    expect([response.status, response.headers.get('content-type')]).toEqual([404, 'text/plain; charset=utf-8'])
    expect((await get(bob.cookie, '6f1c0000-0000-4000-8000-000000000000')).status).toBe(404)
    expect((await get(alice.cookie, 'not-a-uuid')).status).toBe(404)
    expect((await get(null, 'not-a-uuid')).status).toBe(404)
  })

  it('sends a signed-out visitor to sign in, and draws nothing', async () => {
    const { user } = await signedIn()
    const id = await highlight(user.id, PRIDE)
    const response = await get(null, id)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      `/login?next=${encodeURIComponent(`/account/highlights/image/${id}`)}`,
    )
  })

  it('refuses the 61st card in an hour, saying when to try again', async () => {
    const { user, cookie } = await signedIn()
    const id = await highlight(user.id, PRIDE)
    for (let i = 0; i < 60; i++) expect(takeQuoteCard(user.id)).toBeNull()
    const response = await get(cookie, id)
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(3500)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('answers 500 when the database fails, saying nothing of why', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      const failed = await get(cookie, '6f1c0000-0000-4000-8000-000000000000')
      expect([failed.status, await failed.text()]).toEqual([500, 'Something went wrong. Try again in a few minutes.'])
      expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[quote card\] /)
    } finally {
      errors.mockRestore()
    }
  })
})
