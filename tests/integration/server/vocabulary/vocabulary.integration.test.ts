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
import { bookFlashcardsState } from '~/server/flashcards/page'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { handleVocabularyForm, handleWordChange, handleWordSave } from '~/server/vocabulary/actions'
import { bookVocabularyState, vocabularyBooksState } from '~/server/vocabulary/page'
import { bookWords, deleteBookWords, wordBooks } from '~/server/vocabulary/store'
import type { FlashcardView } from '~/shared/flashcards/contract'
import { MAX_CARDS_PER_BOOK, MAX_CARDS_PER_USER } from '~/shared/flashcards/limits'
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

  it('keeps a 60-character term whose key lower-cases longer, as an İ does outside Turkish', async () => {
    const { cookie } = await signedIn()
    const term = `İ${'a'.repeat(59)}`
    expect((await save(cookie, { term })).status).toBe(201)
    expect(await raw`select char_length(term_key) as n from vocabulary_words`).toEqual([{ n: 61 }])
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

  it('saves nothing while the reader has saving turned off, whatever an open tab still thinks', async () => {
    const { user, cookie } = await signedIn()
    await raw`update users set save_words = false where id = ${user.id}`
    expect(await answer(await save(cookie))).toEqual([409, 'off'])
    expect(await raw`select 1 from vocabulary_words`).toHaveLength(0)
    await raw`update users set save_words = true where id = ${user.id}`
    expect((await save(cookie)).status).toBe(201)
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
    expect(await answer(await change(other.cookie, word.id, { card: true }))).toEqual([404, 'not_found'])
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

describe('POST /account/vocabulary, the form', () => {
  const form = (cookie: string, body: string) =>
    handleVocabularyForm(
      new Request(`${origin}/account/vocabulary`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body,
      }),
    )
  const where = (response: Response) => [response.status, response.headers.get('location')]

  it('deletes a book’s words, and answers a missing book or an unknown intent on the page', async () => {
    const { cookie } = await signedIn()
    await saved(cookie)
    await saved(cookie, { term: 'vain' })
    expect(where(await form(cookie, 'intent=delete-book&book=pride-and-prejudice'))).toEqual([
      303,
      '/account/vocabulary?status=deleted-book',
    ])
    expect((await raw`select 1 from vocabulary_words`).count).toBe(0)
    expect(where(await form(cookie, 'intent=delete-book&book=pride-and-prejudice'))).toEqual([
      303,
      '/account/vocabulary?error=missing',
    ])
    expect(where(await form(cookie, 'intent=delete-book&book=Not%20a%20slug'))).toEqual([
      303,
      '/account/vocabulary?error=invalid',
    ])
    expect(where(await form(cookie, 'intent=other'))).toEqual([303, '/account/vocabulary?error=invalid'])
  })

  it('turns saving words off and on, recording each change once', async () => {
    const { user, cookie } = await signedIn()
    const saving = async () =>
      (await raw<{ save_words: boolean }[]>`select save_words from users where id = ${user.id}`)[0]?.save_words
    expect(where(await form(cookie, 'intent=save-words&save=off'))).toEqual([
      303,
      '/account/vocabulary?status=saving-off',
    ])
    expect(await saving()).toBe(false)
    expect(where(await form(cookie, 'intent=save-words&save=off'))).toEqual([
      303,
      '/account/vocabulary?status=saving-off',
    ])
    expect(where(await form(cookie, 'intent=save-words&save=on'))).toEqual([
      303,
      '/account/vocabulary?status=saving-on',
    ])
    expect(await saving()).toBe(true)
    expect(where(await form(cookie, 'intent=save-words&save=maybe'))).toEqual([
      303,
      '/account/vocabulary?error=invalid',
    ])
    expect(await raw`select event, detail from audit_events where user_id = ${user.id} order by id`).toEqual([
      { event: 'vocabulary.saving_changed', detail: { from: true, to: false } },
      { event: 'vocabulary.saving_changed', detail: { from: false, to: true } },
    ])
  })

  it('sends a signed-out reader to sign in, and comes back to the page', async () => {
    const response = await handleVocabularyForm(
      new Request(`${origin}/account/vocabulary`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'intent=save-words&save=off',
      }),
    )
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toMatch(/^\/login\?next=%2Faccount%2Fvocabulary/)
  })
})

describe('the Words page reads', () => {
  const pageRequest = (cookie: string | null) =>
    new Request(`${origin}/account/vocabulary`, { headers: cookie ? { cookie } : {} })

  it('lists every book with words, the latest looked up first, and whether words are saved', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id, 'My Word Book')
    await saved(cookie, { book: book.slug, term: 'ink', position: { chapter: 'only', page: 1 } })
    await saved(cookie)
    await saved(cookie, { term: 'vain' })
    await raw`update vocabulary_words set last_looked_up_at = now() - interval '1 day' where term = 'ink'`
    await raw`insert into vocabulary_words (user_id, book_slug, page, term, term_key, language, definition,
      last_looked_up_at) values (${user.id}, 'gone-book', 1, 'old', 'old', 'en', 'd', now() - interval '2 days')`

    expect(await vocabularyBooksState(pageRequest(cookie))).toEqual({
      kind: 'all',
      saveWords: true,
      books: [
        {
          slug: 'pride-and-prejudice',
          title: 'Pride and Prejudice',
          removed: false,
          words: 2,
          activeAt: expect.any(String),
        },
        { slug: book.slug, title: 'My Word Book', removed: false, words: 1, activeAt: expect.any(String) },
        {
          slug: 'gone-book',
          title: 'A book no longer in the library',
          removed: true,
          words: 1,
          activeAt: expect.any(String),
        },
      ],
    })
    await raw`update users set save_words = false where id = ${user.id}`
    expect(await vocabularyBooksState(pageRequest(cookie))).toMatchObject({ saveWords: false })
    expect(await vocabularyBooksState(pageRequest(null))).toEqual({ kind: 'signed_out' })
  })

  it('gives one book’s words in the order they were saved, with a gone page’s source null, and a 404 for others', async () => {
    const { cookie } = await signedIn()
    const first = await saved(cookie)
    await saved(cookie, { term: 'vain' })
    await raw`update vocabulary_words set page = 999 where id = ${first.id}`
    const state = await bookVocabularyState(pageRequest(cookie), 'pride-and-prejudice')
    if (state.kind !== 'book') throw new Error(state.kind)
    expect(state.book).toEqual({
      slug: 'pride-and-prejudice',
      title: 'Pride and Prejudice',
      href: expect.stringMatching(/^\/library\/.+\/pride-and-prejudice$/),
      language: 'en-GB',
    })
    expect(state.words.map((w) => [w.term, w.source])).toEqual([
      ['proud', null],
      ['vain', { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2' }],
    ])
    expect(await bookVocabularyState(pageRequest(cookie), 'no-such-book')).toEqual({ kind: 'not_found' })
    const owner = await signedIn()
    const book = await privateBook(owner.user.id)
    expect(await bookVocabularyState(pageRequest(cookie), book.slug)).toEqual({ kind: 'not_found' })
    expect(await bookVocabularyState(pageRequest(null), 'pride-and-prejudice')).toEqual({ kind: 'signed_out' })
  })
})

describe('making flashcards from words', () => {
  const cardOf = async (response: Response) =>
    (await response.json()) as { word: WordView; card: FlashcardView; existed: boolean }
  const flashcards = async (cookie: string) => {
    const state = await bookFlashcardsState(
      new Request(`${origin}/account/flashcards`, { headers: { cookie } }),
      'pride-and-prejudice',
    )
    if (state.kind !== 'book') throw new Error(state.kind)
    return state
  }
  const fillCards = (userId: number, n: number, slug = 'pride-and-prejudice') => raw`
    insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
    select ${userId}, ${slug} || case when ${slug} = 'pride-and-prejudice' then '' else '-' || (g / ${MAX_CARDS_PER_BOOK}) end,
      'chapter-1', 1, 'card ' || g, 'b', 'quiz'
    from generate_series(1, ${n}) g`

  it('makes a card at the word’s page that the Flashcards page reviews, and a word with a card answers it', async () => {
    const { cookie } = await signedIn()
    const word = await saved(cookie)
    const made = await change(cookie, word.id, { card: true })
    expect(made.status).toBe(201)
    const body = await cardOf(made)
    expect(body.existed).toBe(false)
    expect(body.card).toMatchObject({
      front: 'proud — “He was the proudest, most disagreeable man in the world.”',
      back: 'Adjective: Feeling pride.',
      source: { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2' },
      box: 0,
    })
    expect(body.word).toEqual({ ...word, cardId: body.card.id })
    expect(await raw`select origin from flashcards`).toEqual([{ origin: 'vocabulary' }])
    const page = await flashcards(cookie)
    expect(page.cards.map((c) => c.id)).toEqual([body.card.id])
    expect(page.due.map((c) => c.id)).toEqual([body.card.id])

    const again = await change(cookie, word.id, { card: true })
    expect(again.status).toBe(200)
    expect(await cardOf(again)).toEqual({ ...body, existed: true })
    expect((await raw`select 1 from flashcards`).count).toBe(1)
  })

  it('lets a word make a new card once its card is deleted on the Flashcards page', async () => {
    const { cookie } = await signedIn()
    const word = await saved(cookie)
    const first = (await cardOf(await change(cookie, word.id, { card: true }))).card
    await raw`delete from flashcards where id = ${first.id}`
    expect(await raw`select card_id from vocabulary_words`).toEqual([{ card_id: null }])
    const second = await change(cookie, word.id, { card: true })
    expect(second.status).toBe(201)
    expect((await cardOf(second)).card.id).not.toBe(first.id)
  })

  it('answers the flashcard caps as saving a card from Ask does', async () => {
    const { user, cookie } = await signedIn()
    const word = await saved(cookie)
    await fillCards(user.id, MAX_CARDS_PER_BOOK)
    const full = await change(cookie, word.id, { card: true })
    expect([full.status, await full.json()]).toEqual([409, { error: 'quota', scope: 'book', max: MAX_CARDS_PER_BOOK }])
    expect(await raw`select card_id from vocabulary_words`).toEqual([{ card_id: null }])

    const other = await signedIn()
    const otherWord = await saved(other.cookie)
    await fillCards(other.user.id, MAX_CARDS_PER_USER, 'book')
    const all = await change(other.cookie, otherWord.id, { card: true })
    expect([all.status, await all.json()]).toEqual([409, { error: 'quota', scope: 'user', max: MAX_CARDS_PER_USER }])
  })

  it('is a 404 for a word on a book that is gone from the library', async () => {
    const { user, cookie } = await signedIn()
    const [gone] = await raw<{ id: string }[]>`
      insert into vocabulary_words (user_id, book_slug, page, term, term_key, language, definition)
      values (${user.id}, 'gone-book', 1, 'old', 'old', 'en', 'd') returning id`
    expect(await answer(await change(cookie, gone?.id ?? '', { card: true }))).toEqual([404, 'not_found'])
  })

  describe('the form’s cards-book', () => {
    const form = (cookie: string, body: string) =>
      handleVocabularyForm(
        new Request(`${origin}/account/vocabulary`, {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
          body,
        }),
      )
    const where = (response: Response) => [response.status, response.headers.get('location')]
    const PAGE = '/account/vocabulary?book=pride-and-prejudice'

    it('makes a card for each word without one, in the order they were saved', async () => {
      const { cookie } = await signedIn()
      const first = await saved(cookie, { term: 'proud' })
      await saved(cookie, { term: 'vain', sentence: 'Vanity and pride are different things.' })
      await saved(cookie, { term: 'civil', sentence: undefined })
      await change(cookie, first.id, { card: true })
      expect(where(await form(cookie, 'intent=cards-book&book=pride-and-prejudice'))).toEqual([
        303,
        `${PAGE}&status=cards-made&made=2`,
      ])
      expect(
        (await raw<{ front: string }[]>`select front from flashcards order by created_at, id`).map((c) => c.front),
      ).toEqual([
        'proud — “He was the proudest, most disagreeable man in the world.”',
        'vain — “Vanity and pride are different things.”',
        'civil',
      ])
      expect(await raw`select 1 from vocabulary_words where card_id is null`).toHaveLength(0)
      expect(where(await form(cookie, 'intent=cards-book&book=pride-and-prejudice'))).toEqual([
        303,
        `${PAGE}&status=cards-made&made=0`,
      ])
    })

    it('links a word to a card the book already has with its front, without counting it as made', async () => {
      const { user, cookie } = await signedIn()
      await saved(cookie, { term: 'civil', sentence: undefined })
      await raw`insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
        values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'civil', 'From Ask.', 'flashcards')`
      expect(where(await form(cookie, 'intent=cards-book&book=pride-and-prejudice'))).toEqual([
        303,
        `${PAGE}&status=cards-made&made=0`,
      ])
      expect(await raw`select 1 from vocabulary_words where card_id is null`).toHaveLength(0)
      expect((await raw`select 1 from flashcards`).count).toBe(1)
    })

    it('stops at the first cap, keeping the cards made before it', async () => {
      const { user, cookie } = await signedIn()
      await saved(cookie, { term: 'proud' })
      await saved(cookie, { term: 'vain' })
      await saved(cookie, { term: 'civil' })
      await fillCards(user.id, MAX_CARDS_PER_BOOK - 1)
      expect(where(await form(cookie, 'intent=cards-book&book=pride-and-prejudice'))).toEqual([
        303,
        `${PAGE}&error=quota&scope=book&made=1`,
      ])
      expect(await raw`select term from vocabulary_words where card_id is not null`).toEqual([{ term: 'proud' }])
    })

    it('answers a book that isn’t the reader’s, or no book, on the page', async () => {
      const { cookie } = await signedIn()
      const owner = await signedIn()
      const book = await privateBook(owner.user.id)
      expect(where(await form(cookie, `intent=cards-book&book=${book.slug}`))).toEqual([
        303,
        '/account/vocabulary?error=missing',
      ])
      expect(where(await form(cookie, 'intent=cards-book'))).toEqual([303, '/account/vocabulary?error=invalid'])
    })
  })
})
