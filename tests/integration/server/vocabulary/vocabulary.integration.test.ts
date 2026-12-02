import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb, type Pool } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { type BookRef, refFor } from '~/server/books/ref'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { handleWordChange, handleWordSave } from '~/server/vocabulary/actions'
import { bookWords, deleteBookWords, wordBooks } from '~/server/vocabulary/store'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { WordView } from '~/shared/vocabulary/contract'
import { MAX_WORDS_PER_BOOK, MAX_WORDS_PER_USER } from '~/shared/vocabulary/limits'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE: BookRef = refFor('pride-and-prejudice')

let users = 0
async function signedIn() {
  const user = await testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

async function privateBook(userId: number, title = 'Notes', language = 'en') {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada', language, details: NO_DETAILS, chapterCount: 1 },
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

const wordBody = (over: Record<string, unknown> = {}) => ({
  book: 'pride-and-prejudice',
  term: 'proud',
  position: { chapter: 'chapter-3', page: 2 },
  sentence: 'He was the proudest, most disagreeable man in the world.',
  language: 'en',
  definition: 'Adjective: Feeling pride.',
  ...over,
})
const save = (cookie: string | null, over: Record<string, unknown> = {}) =>
  handleWordSave(post('/account/vocabulary/new', cookie, wordBody(over)))
const change = (cookie: string | null, id: string, body: unknown) =>
  handleWordChange(post(`/account/vocabulary/${id}`, cookie, body), id)
const answer = async (response: Response) => [
  response.status,
  response.status === 403 ? null : (((await response.json()) as { error?: string }).error ?? null),
]
async function saved(cookie: string, over: Record<string, unknown> = {}) {
  const response = await save(cookie, over)
  expect(response.status).toBe(201)
  return ((await response.json()) as { word: WordView }).word
}

describe('the vocabulary_words table', () => {
  it('belongs to exactly one book, refuses out-of-range values, and keeps a word once per book', async () => {
    const { user } = await signedIn()
    const book = await privateBook(user.id)
    interface Values {
      term?: string
      key?: string
      definition?: string
      sentence?: string | null
      lemma?: string | null
    }
    const insert = (slug: string | null, bookId: string | null, values: Values = {}) => {
      const { term = 'proud', key = term, definition = 'd', sentence = null, lemma = null } = values
      return raw`insert into vocabulary_words (user_id, book_slug, user_book_id, page, term, term_key, lemma, language,
            sentence, definition)
          values (${user.id}, ${slug}, ${bookId}, 1, ${term}, ${key}, ${lemma}, 'en', ${sentence}, ${definition})`
    }
    await expect(insert(null, null)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', book.id)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, { term: '' })).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, { term: 'x'.repeat(61) })).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, { lemma: '' })).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, { sentence: 'x'.repeat(1_001) })).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, { definition: 'x'.repeat(501) })).rejects.toThrow(/check/)
    await insert('pride-and-prejudice', null)
    await expect(insert('pride-and-prejudice', null, { term: 'Proud', key: 'proud' })).rejects.toThrow(/unique/)
    await insert(null, book.id)
    await expect(insert(null, book.id)).rejects.toThrow(/unique/)
  })
})

describe('POST /account/vocabulary/new', () => {
  it('saves a word on a catalogue book with its sentence, page and definition', async () => {
    const { user, cookie } = await signedIn()
    const response = await save(cookie, { lemma: 'pride' })
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.json()).toEqual({
      existed: false,
      word: {
        id: expect.any(String),
        term: 'proud',
        lemma: 'pride',
        language: 'en',
        sentence: 'He was the proudest, most disagreeable man in the world.',
        definition: 'Adjective: Feeling pride.',
        source: { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2' },
        cardId: null,
        lookups: 1,
        createdAt: expect.any(String),
      },
    })
    const [stored] = await raw`
      select book_slug, chapter, page, term_key from vocabulary_words where user_id = ${user.id}`
    expect(stored).toEqual({ book_slug: 'pride-and-prejudice', chapter: 'chapter-3', page: 2, term_key: 'proud' })
  })

  it('counts a word looked up again in the same book, keeping its first sentence and page', async () => {
    const { cookie } = await signedIn()
    const first = await saved(cookie)
    const again = await save(cookie, {
      term: 'Proud',
      sentence: 'A later sentence.',
      position: { chapter: 'chapter-5', page: 1 },
    })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ word: { ...first, lookups: 2 }, existed: true })
    const [row] = await raw<{ lookups: number; created_at: Date; last_looked_up_at: Date }[]>`
      select lookups, created_at, last_looked_up_at from vocabulary_words`
    expect(row?.lookups).toBe(2)
    expect(row?.last_looked_up_at.getTime()).toBeGreaterThanOrEqual(row?.created_at.getTime() ?? Infinity)
    expect((await raw`select 1 from vocabulary_words`).count).toBe(1)
  })

  it('keeps the same word in two books as two entries', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id)
    await saved(cookie)
    await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 1 } })
    expect((await raw`select 1 from vocabulary_words`).count).toBe(2)
  })

  it('matches a word in the book’s own language: a Turkish İ is the key of i, not of i̇', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id, 'Kitap', 'tr')
    await saved(cookie, { book: book.slug, term: 'İstanbul', language: 'tr', position: { chapter: 'only', page: 1 } })
    expect(await raw`select term_key from vocabulary_words`).toEqual([{ term_key: 'istanbul' }])
  })

  it('saves a word on the reader’s own private book, and is a 404 on another reader’s', async () => {
    const owner = await signedIn()
    const book = await privateBook(owner.user.id)
    const word = await saved(owner.cookie, { book: book.slug, position: { chapter: 'only', page: 2 } })
    expect(word.source).toEqual({ pageHref: `/read/${book.slug}/only/2`, label: 'Ch. 1 · p. 2' })
    const other = await signedIn()
    expect(await answer(await save(other.cookie, { book: book.slug, position: { chapter: 'only', page: 1 } }))).toEqual(
      [404, 'not_found'],
    )
  })

  it('maps every refusal to its status and code', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await save(null))).toEqual([401, 'signed_out'])
    expect(await answer(await save(cookie, { book: 'no-such-book' }))).toEqual([404, 'not_found'])
    expect(await answer(await save(cookie, { term: '' }))).toEqual([400, 'invalid'])
    expect(await answer(await save(cookie, { position: { chapter: 'chapter-3', page: 99 } }))).toEqual([400, 'invalid'])
    expect(await answer(await handleWordSave(post('/account/vocabulary/new', cookie, 'not json')))).toEqual([
      400,
      'invalid',
    ])
    expect(await raw`select 1 from vocabulary_words`).toHaveLength(0)
  })

  it('allows 2,000 words per book and 20,000 in all (409 quota), and still counts a word already there', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into vocabulary_words (user_id, book_slug, page, term, term_key, language, definition)
      select ${user.id}, 'pride-and-prejudice', 1, 'word' || g, 'word' || g, 'en', 'd'
      from generate_series(1, ${MAX_WORDS_PER_BOOK}) g`
    const full = await save(cookie)
    expect([full.status, await full.json()]).toEqual([409, { error: 'quota', scope: 'book', max: MAX_WORDS_PER_BOOK }])
    const counted = await save(cookie, { term: 'word7' })
    expect(counted.status).toBe(200)

    const other = await signedIn()
    await raw`
      insert into vocabulary_words (user_id, book_slug, page, term, term_key, language, definition)
      select ${other.user.id}, 'book-' || (g / ${MAX_WORDS_PER_BOOK}), 1, 'word' || g, 'word' || g, 'en', 'd'
      from generate_series(1, ${MAX_WORDS_PER_USER}) g`
    const all = await save(other.cookie)
    expect([all.status, await all.json()]).toEqual([409, { error: 'quota', scope: 'user', max: MAX_WORDS_PER_USER }])
  })
})

describe('POST /account/vocabulary/<id>', () => {
  it('deletes the reader’s own word, once', async () => {
    const { cookie } = await signedIn()
    const word = await saved(cookie)
    const deleted = await change(cookie, word.id, { delete: true })
    expect([deleted.status, await deleted.json()]).toEqual([200, { deleted: true }])
    expect(await answer(await change(cookie, word.id, { delete: true }))).toEqual([404, 'not_found'])
    expect(await raw`select 1 from vocabulary_words`).toHaveLength(0)
  })

  it('is a 404 for another reader’s word, and checks the rest', async () => {
    const owner = await signedIn()
    const word = await saved(owner.cookie)
    const other = await signedIn()
    expect(await answer(await change(other.cookie, word.id, { delete: true }))).toEqual([404, 'not_found'])
    expect(await raw`select 1 from vocabulary_words`).toHaveLength(1)
    expect(await answer(await change(owner.cookie, 'not-a-uuid', { delete: true }))).toEqual([404, 'not_found'])
    expect(await answer(await change(null, word.id, { delete: true }))).toEqual([401, 'signed_out'])
    expect(await answer(await change(owner.cookie, word.id, { intent: 'delete' }))).toEqual([400, 'invalid'])
    expect(await answer(await change(owner.cookie, word.id, { card: true }))).toEqual([400, 'invalid'])
  })
})

describe('a database failure', () => {
  it('answers 500 failed, and logs it without the body', async () => {
    const { cookie } = await signedIn()
    const word = await saved(cookie)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = (() => {
      throw new Error('the database went away')
    }) as unknown as Pool
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(broken)
      expect(await answer(await save(cookie, { term: 'disagreeable' }))).toEqual([500, 'failed'])
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(broken)
      expect(await answer(await change(cookie, word.id, { delete: true }))).toEqual([500, 'failed'])
      const lines = errors.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([expect.stringMatching(/^\[word save\] /), expect.stringMatching(/^\[word change\] /)])
      expect(lines.join('\n')).not.toContain('disagreeable')
    } finally {
      errors.mockRestore()
    }
  })
})

describe('the store', () => {
  it('lists a book’s words in the order they were saved, and the books with words, the latest looked up first', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id, 'My Word Book')
    await saved(cookie, { term: 'proud' })
    await saved(cookie, { term: 'vain' })
    await saved(cookie, { book: book.slug, term: 'ink', position: { chapter: 'only', page: 1 } })
    await raw`update vocabulary_words set last_looked_up_at = now() - interval '1 day' where term = 'ink'`

    expect((await bookWords(db(), user.id, PRIDE)).map((w) => w.term)).toEqual(['proud', 'vain'])
    expect((await wordBooks(db(), user.id)).map((b) => [b.book, b.words])).toEqual([
      [PRIDE, 2],
      [refFor(book.slug), 1],
    ])
    expect(await deleteBookWords(db(), user.id, PRIDE)).toBe(2)
    expect(await deleteBookWords(db(), user.id, PRIDE)).toBe(0)
    expect((await wordBooks(db(), user.id)).map((b) => b.words)).toEqual([1])
  })

  it('goes with the user and with the private book', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id)
    await saved(cookie, { book: book.slug, position: { chapter: 'only', page: 1 } })
    await saved(cookie)
    expect(await deleteBook(db(), user.id, book.id)).toBeTruthy()
    expect(await raw`select book_slug from vocabulary_words`).toEqual([{ book_slug: 'pride-and-prejudice' }])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from vocabulary_words`).toHaveLength(0)
  })
})
