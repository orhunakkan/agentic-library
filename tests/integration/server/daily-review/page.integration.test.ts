import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { handleDailyReviewForm, handleReviewAction } from '~/server/daily-review/actions'
import { dailyReviewState, dailyReviewSummary } from '~/server/daily-review/page'
import { markReviewed, setDailySize, todaysPicks } from '~/server/daily-review/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { ChapterBook } from '~/shared/content/schema'
import { bookPages } from '~/shared/highlights/page-text'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'

const pride = JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook
const page2 = bookPages(pride).find((p) => p.chapterSlug === 'chapter-6' && p.page === 2)
if (!page2) throw new Error('fixture page missing')
const passage = page2.text.slice(100, 160)

let users = 0
async function signedIn() {
  const user = await testUser(db(), `review-page-${++users}`, null)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

/** A highlight of chapter 6, page 2's passage in Pride and Prejudice, which the reader can find. */
async function foundHighlight(userId: number, note: string | null = null): Promise<string> {
  const text = page2?.text ?? ''
  const [row] = await raw<{ id: string }[]>`
    insert into highlights
      (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color, note)
    values (${userId}, 'pride-and-prejudice', 'chapter-6', 2, 100, 160, ${passage}, ${text.slice(68, 100)},
      ${text.slice(160, 192)}, 'green', ${note})
    returning id`
  return row?.id ?? ''
}

/** A highlight in one of the reader's own books whose passage is no longer on its page. */
async function lostHighlight(userId: number, bookId: string): Promise<string> {
  const [row] = await raw<{ id: string }[]>`
    insert into highlights
      (user_id, user_book_id, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
    values (${userId}, ${bookId}, 'one', 1, 0, 6, 'Nowhere to be found', '', '', 'pink')
    returning id`
  return row?.id ?? ''
}

const state = (cookie: string | null) =>
  dailyReviewState(new Request(`${origin}/account/review`, { headers: cookie ? { cookie } : {} }))

const summary = (cookie: string | null) =>
  dailyReviewSummary(new Request(`${origin}/library`, { headers: cookie ? { cookie } : {} }))

const act = (cookie: string | null, id: string, body: unknown) =>
  handleReviewAction(
    new Request(`${origin}/account/review/${id}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    id,
  )

const form = (cookie: string | null, fields: Record<string, string>) =>
  handleDailyReviewForm(
    new Request(`${origin}/account/review`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(fields).toString(),
    }),
  )

const sentTo = (response: Response) => [response.status, response.headers.get('location')]

describe('the daily review state', () => {
  it('is signed out without a session', async () => {
    expect(await state(null)).toEqual({ state: 'signed_out' })
  })

  it('answers today’s picks in their order, each with its book and place, and which are done', async () => {
    const { user, cookie } = await signedIn()
    const found = await foundHighlight(user.id, 'Elizabeth, sharp.')
    const book = await readyEbook(raw, user.id)
    const lost = await lostHighlight(user.id, book)
    const picks = await todaysPicks(db(), user.id, new Date())
    expect(await markReviewed(db(), user.id, lost, 'keep', new Date())).toBe('done')
    const answer = await state(cookie)
    if (answer.state !== 'ready') throw new Error(answer.state)
    expect(answer).toMatchObject({ day: picks.day, size: 5 })
    expect(answer.items.map((item) => item.id)).toEqual(picks.ids)
    const [title] = await raw<
      { title: string; author: string }[]
    >`select title, author from user_books where id = ${book}`
    expect(answer.items.find((item) => item.id === found)).toEqual({
      id: found,
      text: passage,
      note: 'Elizabeth, sharp.',
      color: 'green',
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen' },
      href: `/read/pride-and-prejudice/chapter-6/2#highlight-${found}`,
      label: 'Ch. 6 · p. 2',
      done: false,
    })
    expect(answer.items.find((item) => item.id === lost)).toEqual({
      id: lost,
      text: 'Nowhere to be found',
      note: null,
      color: 'pink',
      book: { slug: privateBookSlug(book), title: title?.title, author: title?.author },
      href: null,
      label: null,
      done: true,
    })
    expect(await summary(cookie)).toEqual({ state: 'ready', left: 1, total: 2 })
  })

  it('drops a highlight deleted after it was picked', async () => {
    const { user, cookie } = await signedIn()
    const kept = await foundHighlight(user.id)
    const gone = await foundHighlight(user.id)
    await todaysPicks(db(), user.id, new Date())
    await raw`delete from highlights where id = ${gone}`
    const answer = await state(cookie)
    expect(answer.state === 'ready' && answer.items.map((item) => item.id)).toEqual([kept])
    expect(await summary(cookie)).toEqual({ state: 'ready', left: 1, total: 1 })
  })

  it('shows no picks when the review is off, and the card hides when off, empty or signed out', async () => {
    const { user, cookie } = await signedIn()
    expect(await summary(cookie)).toEqual({ state: 'hidden' })
    await foundHighlight(user.id)
    await setDailySize(db(), user.id, 0)
    expect(await state(cookie)).toMatchObject({ state: 'ready', size: 0, items: [] })
    expect(await summary(cookie)).toEqual({ state: 'hidden' })
    expect(await summary(null)).toEqual({ state: 'hidden' })
  })

  it('counts a day with every highlight done as none left', async () => {
    const { user, cookie } = await signedIn()
    const id = await foundHighlight(user.id)
    await todaysPicks(db(), user.id, new Date())
    await markReviewed(db(), user.id, id, 'keep', new Date())
    expect(await summary(cookie)).toEqual({ state: 'ready', left: 0, total: 1 })
  })

  it('is unavailable when the database fails', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(await state(cookie)).toEqual({ state: 'unavailable' })
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(await summary(cookie)).toEqual({ state: 'hidden' })
    } finally {
      errors.mockRestore()
    }
  })
})

describe('the review endpoint', () => {
  it('marks one of today’s picks done, and refuses anything else', async () => {
    const { user, cookie } = await signedIn()
    const id = await foundHighlight(user.id)
    const late = await foundHighlight((await signedIn()).user.id)
    await todaysPicks(db(), user.id, new Date())
    expect(await act(null, id, { action: 'keep' }).then((r) => r.status)).toBe(401)
    const invalid = await act(cookie, id, { action: 'again' })
    expect([invalid.status, await invalid.json()]).toEqual([400, { error: 'invalid' }])
    const notId = await act(cookie, 'not-an-id', { action: 'keep' })
    expect([notId.status, await notId.json()]).toEqual([404, { error: 'not_found' }])
    const theirs = await act(cookie, late, { action: 'keep' })
    expect([theirs.status, await theirs.json()]).toEqual([404, { error: 'not_found' }])
    const done = await act(cookie, id, { action: 'less' })
    expect([done.status, done.headers.get('cache-control'), await done.json()]).toEqual([
      200,
      'private, no-store',
      { done: true },
    ])
    expect(await raw`select retired_at from highlight_reviews where highlight_id = ${id}`).toEqual([
      { retired_at: null },
    ])
  })
})

describe('the Daily review page’s forms', () => {
  it('reviews one of today’s picks and goes back to the page', async () => {
    const { user, cookie } = await signedIn()
    const id = await foundHighlight(user.id)
    await todaysPicks(db(), user.id, new Date())
    expect(sentTo(await form(cookie, { intent: 'review', id, action: 'retire' }))).toEqual([303, '/account/review'])
    const answer = await state(cookie)
    expect(answer.state === 'ready' && answer.items[0]?.done).toBe(true)
    expect(sentTo(await form(cookie, { intent: 'review', id: 'nope', action: 'keep' }))).toEqual([
      303,
      '/account/review?error=missing',
    ])
    expect(sentTo(await form(cookie, { intent: 'review', id, action: 'again' }))).toEqual([
      303,
      '/account/review?error=invalid',
    ])
  })

  it('sets the size from the list, and refuses another', async () => {
    const { user, cookie } = await signedIn()
    expect(sentTo(await form(cookie, { intent: 'size', size: '10' }))).toEqual([303, '/account/review?status=size'])
    expect(await raw`select daily_review_size from users where id = ${user.id}`).toEqual([{ daily_review_size: 10 }])
    expect(sentTo(await form(cookie, { intent: 'size', size: '0' }))).toEqual([303, '/account/review?status=size'])
    expect(sentTo(await form(cookie, { intent: 'size', size: '7' }))).toEqual([303, '/account/review?error=invalid'])
    expect(sentTo(await form(cookie, { intent: 'size', size: '' }))).toEqual([303, '/account/review?error=invalid'])
    expect(sentTo(await form(cookie, { intent: 'other' }))).toEqual([303, '/account/review?error=invalid'])
    expect(await raw`select daily_review_size from users where id = ${user.id}`).toEqual([{ daily_review_size: 0 }])
  })

  it('sends a signed-out reader to sign in, and a failing database back with unavailable', async () => {
    expect(sentTo(await form(null, { intent: 'size', size: '3' }))).toEqual([303, '/login?next=%2Faccount%2Freview'])
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(sentTo(await form(cookie, { intent: 'size', size: '3' }))).toEqual([
        303,
        '/account/review?error=unavailable',
      ])
    } finally {
      errors.mockRestore()
    }
  })
})
