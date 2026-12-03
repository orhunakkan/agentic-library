import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { type BookRef, refFor } from '~/server/books/ref'
import { handleCardChange, handleCardSave, handleFlashcardsForm } from '~/server/flashcards/actions'
import { handleAnkiExport, handleAnkiExportAll } from '~/server/flashcards/export'
import { bookFlashcardsState, flashcardBooksState } from '~/server/flashcards/page'
import { bookCards, cardBooks, deleteBookCards, dueCards, reviewCard, saveCard } from '~/server/flashcards/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import type { FlashcardView } from '~/shared/flashcards/contract'
import { MAX_CARDS_PER_BOOK, MAX_CARDS_PER_USER } from '~/shared/flashcards/limits'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE: BookRef = refFor('pride-and-prejudice')
const DAY = 86_400_000

let users = 0
/** A plain member: no grant and no subscription, so every case shows Flashcards work for any account. */
async function signedIn() {
  const user = await testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

async function privateBook(userId: number, title = 'Notes') {
  const start = await startImport(
    db(),
    userId,
    {
      title,
      author: 'Ada',
      language: 'en',
      details: NO_DETAILS,
      chapterCount: 1,
    },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(
    db(),
    userId,
    start.id,
    0,
    { title: 'Only', pages: ['<p>One.</p>', '<p>Two.</p>'] },
    DEFAULT_LIMITS,
  )
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return { id: start.id, slug: privateBookSlug(start.id) }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const saveBody = (over: Record<string, unknown> = {}) => ({
  book: 'pride-and-prejudice',
  front: 'Who is Mr. Darcy?',
  back: 'A rich and proud gentleman.',
  position: { chapter: 'chapter-3', page: 2 },
  origin: 'flashcards',
  ...over,
})
const save = (cookie: string | null, over: Record<string, unknown> = {}) =>
  handleCardSave(post('/account/flashcards/new', cookie, saveBody(over)))
const change = (cookie: string | null, id: string, body: unknown) =>
  handleCardChange(post(`/account/flashcards/${id}`, cookie, body), id)
const answer = async (response: Response) => [
  response.status,
  ((await response.json()) as { error?: string }).error ?? null,
]
async function saved(cookie: string, over: Record<string, unknown> = {}) {
  const response = await save(cookie, over)
  expect(response.status).toBe(201)
  return ((await response.json()) as { card: FlashcardView }).card
}
const pageRequest = (cookie: string | null) =>
  new Request(`${origin}/account/flashcards`, { headers: cookie ? { cookie } : {} })

describe('the flashcards table', () => {
  it('belongs to exactly one book, and refuses out-of-range values', async () => {
    const { user } = await signedIn()
    const book = await privateBook(user.id)
    const insert = (slug: string | null, bookId: string | null, front = 'f', back = 'b', box = 0) =>
      raw`insert into flashcards (user_id, book_slug, user_book_id, page, front, back, origin, box)
          values (${user.id}, ${slug}, ${bookId}, 1, ${front}, ${back}, 'quiz', ${box})`
    await expect(insert(null, null)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', book.id)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, '')).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, 'f'.repeat(201))).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, 'f', 'b'.repeat(501))).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, 'f', 'b', 6)).rejects.toThrow(/check/)
    await insert('pride-and-prejudice', null)
    await expect(insert('pride-and-prejudice', null)).rejects.toThrow(/unique/)
    await insert(null, book.id)
  })
})

describe('POST /account/flashcards/new', () => {
  it('saves a card on a catalogue book with the server’s page label, and the same front again is the same card', async () => {
    const { user, cookie } = await signedIn()
    const response = await save(cookie)
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = (await response.json()) as { card: FlashcardView; existed: boolean }
    expect(body).toEqual({
      existed: false,
      card: {
        id: expect.any(String),
        front: 'Who is Mr. Darcy?',
        back: 'A rich and proud gentleman.',
        source: { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2' },
        dueAt: expect.any(String),
        createdAt: expect.any(String),
      },
    })
    expect(new Date(body.card.dueAt).getTime()).toBeLessThanOrEqual(Date.now())
    const [stored] = await raw`select book_slug, chapter, page, origin from flashcards where user_id = ${user.id}`
    expect(stored).toEqual({ book_slug: 'pride-and-prejudice', chapter: 'chapter-3', page: 2, origin: 'flashcards' })

    const again = await save(cookie, { back: 'Something else', origin: 'quiz' })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ card: body.card, existed: true })
    expect(await raw`select 1 from flashcards`).toHaveLength(1)
  })

  it('saves a card on the reader’s own private book, by printed page or chapter', async () => {
    const { cookie, user } = await signedIn()
    const book = await privateBook(user.id)
    const card = await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 2 } })
    expect(card.source).toEqual({ pageHref: `/read/${book.slug}/only/2`, label: 'Ch. 1 · p. 2' })
  })

  it('maps every refusal to its status and code', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await save(null))).toEqual([401, 'signed_out'])
    expect(await answer(await save(cookie, { book: 'no-such-book' }))).toEqual([404, 'not_found'])
    expect(await answer(await save(cookie, { label: 'Ch. 99' }))).toEqual([400, 'invalid'])
    expect(await answer(await save(cookie, { front: '' }))).toEqual([400, 'invalid'])
    expect(await answer(await save(cookie, { position: { chapter: 'chapter-3', page: 99 } }))).toEqual([400, 'invalid'])
    expect(await answer(await save(cookie, { position: { printedPage: 2 } }))).toEqual([400, 'invalid'])
    expect(await answer(await handleCardSave(post('/account/flashcards/new', cookie, 'not json')))).toEqual([
      400,
      'invalid',
    ])
    expect(await raw`select 1 from flashcards`).toHaveLength(0)
  })

  it('is a 404 on another user’s private book', async () => {
    const owner = await signedIn()
    const book = await privateBook(owner.user.id)
    const other = await signedIn()
    expect(await answer(await save(other.cookie, { book: book.slug, position: { chapter: 'only', page: 1 } }))).toEqual(
      [404, 'not_found'],
    )
  })

  it('allows 1,000 cards per book and 10,000 in all (409 quota)', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
      select ${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'card ' || g, 'b', 'quiz'
      from generate_series(1, ${MAX_CARDS_PER_BOOK}) g`
    const full = await save(cookie)
    expect([full.status, await full.json()]).toEqual([409, { error: 'quota', scope: 'book', max: MAX_CARDS_PER_BOOK }])
    expect((await save(cookie, { front: 'card 7' })).status).toBe(200)

    const other = await signedIn()
    await raw`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
      select ${other.user.id}, 'book-' || (g / ${MAX_CARDS_PER_BOOK}), 'chapter-1', 1, 'card ' || g, 'b', 'quiz'
      from generate_series(1, ${MAX_CARDS_PER_USER}) g`
    const all = await save(other.cookie)
    expect([all.status, await all.json()]).toEqual([409, { error: 'quota', scope: 'user', max: MAX_CARDS_PER_USER }])
  })
})

describe('POST /account/flashcards/new, a card written by hand', () => {
  const manual = { origin: 'manual', position: undefined }

  it('saves a card with no page and no source, due now', async () => {
    const { user, cookie } = await signedIn()
    const card = await saved(cookie, manual)
    expect(card).toMatchObject({ front: 'Who is Mr. Darcy?', source: null })
    expect(new Date(card.dueAt).getTime()).toBeLessThanOrEqual(Date.now())
    const [stored] = await raw`select chapter, page, origin from flashcards where user_id = ${user.id}`
    expect(stored).toEqual({ chapter: null, page: null, origin: 'manual' })
    const state = await bookFlashcardsState(pageRequest(cookie), 'pride-and-prejudice')
    expect(state.kind === 'book' && state.due.map((c) => [c.front, c.source])).toEqual([['Who is Mr. Darcy?', null]])
  })

  it('saves a card written in the reader at its page', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie, { origin: 'manual' })
    expect(card.source).toEqual({ pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2' })
  })

  it('needs the page for a card from Ask', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await save(cookie, { position: undefined }))).toEqual([400, 'invalid'])
  })

  it('counts against the book’s cap, and is a 404 on another reader’s book', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
      select ${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'card ' || g, 'b', 'quiz'
      from generate_series(1, ${MAX_CARDS_PER_BOOK}) g`
    const full = await save(cookie, manual)
    expect([full.status, await full.json()]).toEqual([409, { error: 'quota', scope: 'book', max: MAX_CARDS_PER_BOOK }])
    const owner = await signedIn()
    const book = await privateBook(owner.user.id)
    expect(await answer(await save(cookie, { ...manual, book: book.slug }))).toEqual([404, 'not_found'])
  })

  it('is refused by the table with a chapter but no page', async () => {
    const { user } = await signedIn()
    await expect(
      raw`insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
          values (${user.id}, 'pride-and-prejudice', 'chapter-1', null, 'f', 'b', 'manual')`,
    ).rejects.toThrow(/check/)
  })
})

describe('POST /account/flashcards/<id>', () => {
  it('schedules a card in Leitner box 3 from that box on its first review, and stops writing the box', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie)
    await raw`update flashcards set box = 3, reviewed_at = now() - interval '7 days', due_at = now() where id = ${card.id}`
    const good = await change(cookie, card.id, { review: 'good' })
    expect(good.status).toBe(200)
    const after = ((await good.json()) as { card: FlashcardView }).card
    expect(after).toMatchObject({ id: card.id, source: card.source })
    expect(after).not.toHaveProperty('box')
    expect((new Date(after.dueAt).getTime() - Date.now()) / DAY).toBeGreaterThan(7)
    const [row] = await raw<{ box: number; fsrs: { state: number; stability: number; reps: number } }[]>`
      select box, fsrs from flashcards where id = ${card.id}`
    expect(row?.box).toBe(3)
    expect(row?.fsrs).toMatchObject({ state: 2, reps: 4 })
    expect(row?.fsrs.stability).toBeGreaterThan(7)
  })

  it('takes every grade, reading the stored state, and writes one review row for each', async () => {
    const { cookie, user } = await signedIn()
    const card = await saved(cookie)
    const dues: number[] = []
    for (const grade of ['again', 'hard', 'good', 'easy']) {
      const response = await change(cookie, card.id, { review: grade })
      expect(response.status).toBe(200)
      dues.push(new Date(((await response.json()) as { card: FlashcardView }).card.dueAt).getTime())
    }
    expect(dues[0]).toBeGreaterThan(Date.now())
    const reviews = await raw<{ grade: number; user_id: string; revlog: { rating: number; reps?: number } }[]>`
      select grade, user_id, revlog from flashcard_reviews where card_id = ${card.id} order by reviewed_at`
    expect(reviews.map((r) => [r.grade, r.revlog.rating, Number(r.user_id)])).toEqual([
      [1, 1, user.id],
      [2, 2, user.id],
      [3, 3, user.id],
      [4, 4, user.id],
    ])
    const [row] = await raw<
      { fsrs: { reps: number; lapses: number } }[]
    >`select fsrs from flashcards where id = ${card.id}`
    expect(row?.fsrs.reps).toBe(4)
  })

  it('seeds the state again from the box when what is stored isn’t a state', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie)
    await raw`update flashcards set fsrs = ${raw.json({ stability: 'high' })} where id = ${card.id}`
    expect((await change(cookie, card.id, { review: 'good' })).status).toBe(200)
    const [row] = await raw<{ fsrs: { reps: number } }[]>`select fsrs from flashcards where id = ${card.id}`
    expect(row?.fsrs.reps).toBe(1)
  })

  it('still takes good and again from an old client, and refuses anything else', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie)
    expect((await change(cookie, card.id, { review: 'good' })).status).toBe(200)
    expect((await change(cookie, card.id, { review: 'again' })).status).toBe(200)
    expect(await answer(await change(cookie, card.id, { review: 'good', box: 5 }))).toEqual([400, 'invalid'])
    expect(await answer(await change(cookie, card.id, { review: 'perfect' }))).toEqual([400, 'invalid'])
    expect((await change(cookie, card.id, { delete: true })).status).toBe(200)
    expect(await answer(await change(cookie, card.id, { delete: true }))).toEqual([404, 'not_found'])
    expect(await raw`select 1 from flashcard_reviews`).toHaveLength(0)
  })

  it('is a 404 for another user’s card, for a review and a delete, and checks the rest', async () => {
    const owner = await signedIn()
    const card = await saved(owner.cookie)
    const other = await signedIn()
    expect(await answer(await change(other.cookie, card.id, { review: 'good' }))).toEqual([404, 'not_found'])
    expect(await answer(await change(other.cookie, card.id, { delete: true }))).toEqual([404, 'not_found'])
    expect(await raw`select box, fsrs from flashcards`).toEqual([{ box: 0, fsrs: null }])
    expect(await raw`select 1 from flashcard_reviews`).toHaveLength(0)

    expect(await answer(await change(owner.cookie, 'not-a-uuid', { delete: true }))).toEqual([404, 'not_found'])
    expect(await answer(await change(null, card.id, { delete: true }))).toEqual([401, 'signed_out'])
    expect(await answer(await change(owner.cookie, card.id, { intent: 'delete' }))).toEqual([400, 'invalid'])
  })
})

describe('POST /account/flashcards/<id>, an edit', () => {
  it('changes the front and back, keeps the schedule, and answers the card', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie)
    await raw`update flashcards set box = 2, due_at = now() + interval '3 days' where id = ${card.id}`
    const [before] = await raw<
      { box: number; due_at: Date }[]
    >`select box, due_at from flashcards where id = ${card.id}`
    const response = await change(cookie, card.id, { edit: { front: 'Who is Darcy?', back: 'Proud.\nRich.' } })
    expect(response.status).toBe(200)
    const edited = ((await response.json()) as { card: FlashcardView }).card
    expect(edited).toMatchObject({ id: card.id, front: 'Who is Darcy?', back: 'Proud.\nRich.', source: card.source })
    const [after] = await raw<{ box: number; due_at: Date; front: string }[]>`
      select box, due_at, front from flashcards where id = ${card.id}`
    expect(after).toEqual({ box: before?.box, due_at: before?.due_at, front: 'Who is Darcy?' })
  })

  it('keeps the same front, or changes only its back', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie)
    const response = await change(cookie, card.id, { edit: { front: card.front, back: 'Only the back.' } })
    expect(response.status).toBe(200)
    expect(((await response.json()) as { card: FlashcardView }).card.back).toBe('Only the back.')
  })

  it('answers 409 exists when another card in the book has that front, and changes nothing', async () => {
    const { cookie, user } = await signedIn()
    const card = await saved(cookie)
    await saved(cookie, { front: 'Who is Elizabeth?' })
    expect(await answer(await change(cookie, card.id, { edit: { front: 'Who is Elizabeth?', back: 'b' } }))).toEqual([
      409,
      'exists',
    ])
    const book = await privateBook(user.id)
    const own = await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 1 } })
    await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 1 }, front: 'Taken' })
    expect(await answer(await change(cookie, own.id, { edit: { front: 'Taken', back: 'b' } }))).toEqual([409, 'exists'])
    expect(await answer(await change(cookie, own.id, { edit: { front: 'Who is Elizabeth?', back: 'b' } }))).toEqual([
      200,
      null,
    ])
    const [row] = await raw<{ front: string }[]>`select front from flashcards where id = ${card.id}`
    expect(row?.front).toBe('Who is Mr. Darcy?')
  })

  it('is a 404 for another reader’s card, and refuses a bad edit', async () => {
    const owner = await signedIn()
    const card = await saved(owner.cookie)
    const other = await signedIn()
    expect(await answer(await change(other.cookie, card.id, { edit: { front: 'Mine', back: 'b' } }))).toEqual([
      404,
      'not_found',
    ])
    expect(await answer(await change(owner.cookie, card.id, { edit: { front: '', back: 'b' } }))).toEqual([
      400,
      'invalid',
    ])
    expect(await raw`select front from flashcards`).toEqual([{ front: 'Who is Mr. Darcy?' }])
  })
})

describe('POST /account/flashcards, the form', () => {
  const form = (cookie: string, body: string) =>
    handleFlashcardsForm(
      new Request(`${origin}/account/flashcards`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body,
      }),
    )

  it('deletes a book’s cards, and answers a missing book or an unknown intent on the page', async () => {
    const { cookie } = await signedIn()
    await saved(cookie)
    await saved(cookie, { front: 'Who is Elizabeth?' })
    const deleted = await form(cookie, 'intent=delete-book&book=pride-and-prejudice')
    expect([deleted.status, deleted.headers.get('location')]).toEqual([303, '/account/flashcards?status=deleted-book'])
    expect((await raw`select 1 from flashcards`).count).toBe(0)
    expect((await form(cookie, 'intent=delete-book&book=pride-and-prejudice')).headers.get('location')).toBe(
      '/account/flashcards?error=missing',
    )
    expect((await form(cookie, 'intent=other&book=pride-and-prejudice')).headers.get('location')).toBe(
      '/account/flashcards?error=invalid',
    )
  })

  it('answers a failing database on the page, logged', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      const failed = await form(cookie, 'intent=delete-book&book=pride-and-prejudice')
      expect(failed.headers.get('location')).toBe('/account/flashcards?error=unavailable')
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringMatching(/^\[flashcards form\] /)])
    } finally {
      errors.mockRestore()
    }
  })
})

describe('a database failure', () => {
  it('answers 500 failed, and logs it without the body', async () => {
    const { cookie } = await signedIn()
    const card = await saved(cookie)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await answer(await save(cookie, { front: 'Another' }))).toEqual([500, 'failed'])
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await answer(await change(cookie, card.id, { review: 'good' }))).toEqual([500, 'failed'])
      const lines = errors.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([
        expect.stringMatching(/^\[flashcard save\] /),
        expect.stringMatching(/^\[flashcard change\] /),
      ])
      expect(lines.join('\n')).not.toContain('Mr. Darcy')
    } finally {
      errors.mockRestore()
    }
  })
})

describe('the store', () => {
  it('reviews only the user’s own card', async () => {
    const owner = await signedIn()
    const other = await signedIn()
    const result = await saveCard(db(), owner.user.id, PRIDE, {
      chapter: 'chapter-1',
      page: 1,
      front: 'f',
      back: 'b',
      origin: 'quiz',
    })
    if (typeof result === 'string') throw new Error(result)
    expect(await reviewCard(db(), other.user.id, result.row.id, 'good', new Date())).toBeNull()
    expect(await reviewCard(db(), owner.user.id, 'nope', 'good', new Date())).toBeNull()
  })

  it('lists due cards the longest overdue first, at most the limit', async () => {
    const { user } = await signedIn()
    const now = new Date()
    for (const [front, daysAgo] of [
      ['a', 1],
      ['b', 5],
      ['c', -2],
      ['d', 3],
    ] as const) {
      await raw`
        insert into flashcards (user_id, book_slug, chapter, page, front, back, origin, due_at)
        values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, ${front}, 'b', 'quiz',
          ${new Date(now.getTime() - daysAgo * DAY)})`
    }
    expect((await dueCards(db(), user.id, PRIDE, now, 20)).map((c) => c.front)).toEqual(['b', 'd', 'a'])
    expect((await dueCards(db(), user.id, PRIDE, now, 2)).map((c) => c.front)).toEqual(['b', 'd'])
    expect((await bookCards(db(), user.id, PRIDE)).map((c) => c.front)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('goes with the user and with the private book, and takes its reviews with it', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id)
    const own = await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 1 } })
    const pride = await saved(cookie)
    await change(cookie, own.id, { review: 'good' })
    await change(cookie, pride.id, { review: 'good' })
    expect(await deleteBook(db(), user.id, book.id)).toBeTruthy()
    expect(await raw`select book_slug from flashcards`).toEqual([{ book_slug: 'pride-and-prejudice' }])
    expect(await raw`select card_id from flashcard_reviews`).toEqual([{ card_id: pride.id }])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from flashcards`).toHaveLength(0)
    expect(await raw`select 1 from flashcard_reviews`).toHaveLength(0)
  })

  it('takes a card’s reviews with it when the card or its book’s cards are deleted', async () => {
    const { cookie, user } = await signedIn()
    const first = await saved(cookie)
    const second = await saved(cookie, { front: 'Who is Elizabeth?' })
    await change(cookie, first.id, { review: 'good' })
    await change(cookie, second.id, { review: 'hard' })
    await change(cookie, first.id, { delete: true })
    expect(await raw`select card_id from flashcard_reviews`).toEqual([{ card_id: second.id }])
    expect(await deleteBookCards(db(), user.id, PRIDE)).toBe(1)
    expect(await raw`select 1 from flashcard_reviews`).toHaveLength(0)
  })
})

describe('the Flashcards page reads', () => {
  it('lists every book with counts, due and the soonest due, the most recently active first', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id, 'My Study Book')
    await saved(cookie)
    await saved(cookie, { front: 'Second' })
    const later = await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 1 } })
    const [pride] = await bookCards(db(), user.id, PRIDE)
    await reviewCard(db(), user.id, pride?.id ?? '', 'good', new Date(Date.now() + 1000))
    await raw`update flashcards set created_at = now() - interval '1 day' where id = ${later.id}`

    const state = await flashcardBooksState(pageRequest(cookie))
    if (state.kind !== 'all') throw new Error(state.kind)
    expect(state.books).toEqual([
      {
        slug: 'pride-and-prejudice',
        title: 'Pride and Prejudice',
        removed: false,
        cards: 2,
        due: 1,
        nextDueAt: expect.any(String),
        activeAt: expect.any(String),
      },
      {
        slug: book.slug,
        title: 'My Study Book',
        removed: false,
        cards: 1,
        due: 1,
        nextDueAt: expect.any(String),
        activeAt: expect.any(String),
      },
    ])
    expect((await cardBooks(db(), user.id, new Date())).map((b) => b.cards)).toEqual([2, 1])
    expect(await flashcardBooksState(pageRequest(null))).toEqual({ kind: 'signed_out' })
    await raw`insert into flashcards (user_id, book_slug, page, front, back, origin)
      values (${user.id}, 'gone-book', 1, 'f', 'b', 'quiz')`
    const withGone = await flashcardBooksState(pageRequest(cookie))
    expect(withGone.kind === 'all' && withGone.books.find((b) => b.slug === 'gone-book')).toMatchObject({
      title: 'A book no longer in the library',
      removed: true,
    })
  })

  it('gives one book’s cards and its queue, with a gone page’s source null, and a 404 for others', async () => {
    const { user, cookie } = await signedIn()
    const first = await saved(cookie)
    await saved(cookie, { front: 'Later card' })
    await raw`update flashcards set page = 999 where id = ${first.id}`
    await raw`update flashcards set due_at = now() + interval '3 days' where front = 'Later card'`
    const state = await bookFlashcardsState(pageRequest(cookie), 'pride-and-prejudice')
    if (state.kind !== 'book') throw new Error(state.kind)
    expect(state.book).toEqual({
      slug: 'pride-and-prejudice',
      title: 'Pride and Prejudice',
      href: expect.stringMatching(/^\/library\/.+\/pride-and-prejudice$/),
    })
    expect(state.cards.map((c) => [c.front, c.source])).toEqual([
      ['Who is Mr. Darcy?', null],
      ['Later card', { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2' }],
    ])
    expect(state.due.map((c) => c.front)).toEqual(['Who is Mr. Darcy?'])

    expect(await bookFlashcardsState(pageRequest(cookie), 'no-such-book')).toEqual({ kind: 'not_found' })
    const owner = await signedIn()
    const book = await privateBook(owner.user.id)
    expect(await bookFlashcardsState(pageRequest(cookie), book.slug)).toEqual({ kind: 'not_found' })
    expect(await bookFlashcardsState(pageRequest(null), 'pride-and-prejudice')).toEqual({ kind: 'signed_out' })
    const own = await bookFlashcardsState(pageRequest(owner.cookie), book.slug)
    expect(own.kind === 'book' && own.book.href).toBe(`/account/books/${book.id}`)
    expect(user.id).not.toBe(owner.user.id)
  })
})

describe('GET /account/flashcards/export, for Anki', () => {
  const exportBook = (cookie: string | null, slug: string) =>
    handleAnkiExport(
      new Request(`${origin}/account/flashcards/export/${slug}`, { headers: cookie ? { cookie } : {} }),
      slug,
    )
  const exportAll = (cookie: string | null) =>
    handleAnkiExportAll(new Request(`${origin}/account/flashcards/export`, { headers: cookie ? { cookie } : {} }))
  const HEADER = '#separator:tab\n#html:false\n#notetype:Basic\n#deck column:3\n#tags column:4\n'

  it('downloads one book’s cards as an Anki text file, with line breaks and quotes kept', async () => {
    const { cookie } = await signedIn()
    await saved(cookie, { front: 'Who is Mr. Darcy?', back: 'A "proud"\ngentleman.' })
    await saved(cookie, { front: 'Who is Elizabeth?', back: 'The heroine.' })
    const response = await exportBook(cookie, 'pride-and-prejudice')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="folio-flashcards-pride-and-prejudice.txt"',
    )
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toBe(
      `${HEADER}Who is Mr. Darcy?\t"A ""proud""\ngentleman."\tFolio::Pride and Prejudice\tfolio\n` +
        'Who is Elizabeth?\tThe heroine.\tFolio::Pride and Prejudice\tfolio\n',
    )
  })

  it('downloads every book’s cards in one file named by the day, each in its own deck', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id, 'My Study Book')
    await saved(cookie)
    await saved(cookie, { book: book.slug, origin: 'manual', position: undefined, front: 'Mine?', back: 'Yes.' })
    const other = await signedIn()
    await saved(other.cookie, { front: 'Not mine' })
    const response = await exportAll(cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="folio-flashcards-${new Date().toISOString().slice(0, 10)}.txt"`,
    )
    const lines = (await response.text()).split('\n')
    expect(lines.slice(5).sort()).toEqual([
      '',
      'Mine?\tYes.\tFolio::My Study Book\tfolio',
      'Who is Mr. Darcy?\tA rich and proud gentleman.\tFolio::Pride and Prejudice\tfolio',
    ])
  })

  it('is the header alone for a reader with no cards', async () => {
    const { cookie } = await signedIn()
    expect(await (await exportAll(cookie)).text()).toBe(HEADER)
    expect(await (await exportBook(cookie, 'pride-and-prejudice')).text()).toBe(HEADER)
  })

  it('sends a signed-out visitor to sign in, and is a 404 for another reader’s book or no book', async () => {
    const signedOut = await exportBook(null, 'pride-and-prejudice')
    expect([signedOut.status, signedOut.headers.get('location')]).toEqual([
      302,
      `/login?next=${encodeURIComponent('/account/flashcards?book=pride-and-prejudice')}`,
    ])
    expect((await exportAll(null)).headers.get('location')).toBe(
      `/login?next=${encodeURIComponent('/account/flashcards')}`,
    )
    const owner = await signedIn()
    const book = await privateBook(owner.user.id)
    await saved(owner.cookie, { book: book.slug, position: { chapter: 'only', page: 1 } })
    const other = await signedIn()
    expect((await exportBook(other.cookie, book.slug)).status).toBe(404)
    expect((await exportBook(other.cookie, 'no-such-book')).status).toBe(404)
    expect((await exportBook(other.cookie, '..%2Fetc')).status).toBe(404)
  })

  it('answers 500 when the database fails during either export, and logs it', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      const response = await exportAll(cookie)
      expect([response.status, await response.text()]).toEqual([
        500,
        'Something went wrong. Try again in a few minutes.',
      ])
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect((await exportBook(cookie, 'pride-and-prejudice')).status).toBe(500)
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[flashcards export all\] /),
        expect.stringMatching(/^\[flashcards export\] /),
      ])
    } finally {
      errors.mockRestore()
    }
  })
})
