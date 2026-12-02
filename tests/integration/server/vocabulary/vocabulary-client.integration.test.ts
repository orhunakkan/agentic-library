import { afterAll, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { deleteWord, makeCard, saveWord } from '~/client/features/vocabulary/vocabulary-client'
import { getConfig } from '~/server/config'
import { closeDb, getDb, type Pool } from '~/server/db'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { handleWordChange, handleWordSave } from '~/server/vocabulary/actions'
import { MAX_CARDS_PER_BOOK } from '~/shared/flashcards/limits'
import type { SaveWordRequest } from '~/shared/vocabulary/contract'
import { MAX_WORDS_PER_BOOK } from '~/shared/vocabulary/limits'

const db = () => getDb()
const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

afterAll(async () => {
  await closeDb()
})

let users = 0

/** Signs a reader in, and routes the client's fetch to the real vocabulary handlers with their cookie. */
async function signedIn(signedOut = false) {
  const user = await testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  const cookie = `${cookieName}=${token}`
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    headers.set('origin', origin)
    if (!signedOut) headers.set('cookie', cookie)
    const request = new Request(`${origin}${path}`, { ...init, headers })
    if (path === '/account/vocabulary/new') return handleWordSave(request)
    const [, id] = /^\/account\/vocabulary\/([^/]+)$/.exec(path) ?? []
    if (!id) throw new Error(`no vocabulary route at ${path}`)
    return handleWordChange(request, decodeURIComponent(id))
  })
  return { user }
}

const word = (over: Partial<SaveWordRequest> = {}): SaveWordRequest => ({
  book: 'pride-and-prejudice',
  term: 'proud',
  position: { chapter: 'chapter-3', page: 2 },
  sentence: 'He was the proudest, most disagreeable man in the world.',
  language: 'en',
  definition: 'Adjective: Feeling pride.',
  ...over,
})

describe('the vocabulary client against the real handlers', () => {
  it('saves a word, counts it again, and deletes it once', async () => {
    await signedIn()
    const first = await saveWord(word())
    expect(first).toEqual({
      ok: true,
      value: { existed: false, word: expect.objectContaining({ term: 'proud', lookups: 1, cardId: null }) },
    })
    const again = await saveWord(word())
    expect(again).toMatchObject({ ok: true, value: { existed: true, word: { lookups: 2 } } })
    if (!first.ok) throw new Error(first.problem)
    expect(await deleteWord(first.value.word.id)).toEqual({ ok: true, value: true })
    expect(await deleteWord(first.value.word.id)).toEqual({ ok: false, problem: 'not_found' })
    expect(await deleteWord(NOWHERE)).toEqual({ ok: false, problem: 'not_found' })
  })

  it('makes a card from a word, answers the same card again, and reads the cap as quota-book', async () => {
    const { user } = await signedIn()
    const saved = await saveWord(word())
    if (!saved.ok) throw new Error(saved.problem)
    const { id } = saved.value.word
    const made = await makeCard(id)
    expect(made).toEqual({
      ok: true,
      value: { existed: false, word: expect.objectContaining({ id, cardId: expect.any(String) }) },
    })
    expect(await makeCard(id)).toEqual(made.ok ? { ok: true, value: { ...made.value, existed: true } } : null)
    expect(await makeCard(NOWHERE)).toEqual({ ok: false, problem: 'not_found' })

    const other = await saveWord(word({ term: 'vain' }))
    if (!other.ok) throw new Error(other.problem)
    await raw`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
      select ${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 'card ' || g, 'b', 'quiz'
      from generate_series(1, ${MAX_CARDS_PER_BOOK}) g`
    expect(await makeCard(other.value.word.id)).toEqual({ ok: false, problem: 'quota-book' })
  })

  it('reads every refusal as its problem', async () => {
    const { user } = await signedIn()
    expect(await saveWord(word({ book: 'no-such-book' }))).toEqual({ ok: false, problem: 'not_found' })
    expect(await saveWord(word({ term: '' }))).toEqual({ ok: false, problem: 'failed' })
    await raw`
      insert into vocabulary_words (user_id, book_slug, page, term, term_key, language, definition)
      select ${user.id}, 'pride-and-prejudice', 1, 'word' || g, 'word' || g, 'en', 'd'
      from generate_series(1, ${MAX_WORDS_PER_BOOK}) g`
    expect(await saveWord(word())).toEqual({ ok: false, problem: 'quota-book' })
  })

  it('says signed_out for a reader whose session is gone, and failed when the server breaks', async () => {
    await signedIn(true)
    expect(await saveWord(word())).toEqual({ ok: false, problem: 'signed_out' })
    await signedIn()
    const broken = (() => {
      throw new Error('the database went away')
    }) as unknown as Pool
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(broken)
      expect(await saveWord(word())).toEqual({ ok: false, problem: 'failed' })
    } finally {
      errors.mockRestore()
    }
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await saveWord(word())).toEqual({ ok: false, problem: 'failed' })
  })
})
