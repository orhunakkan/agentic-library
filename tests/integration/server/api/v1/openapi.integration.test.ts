import { afterAll, describe, expect } from 'vitest'
import { handleTokenCreate, handleTokenList, handleTokenRevoke } from '~/server/access-tokens/actions'
import { handleBook, handleBooks } from '~/server/api/v1/books'
import { handleCards } from '~/server/api/v1/cards'
import { handleHighlights } from '~/server/api/v1/highlights'
import { handleNote, handleNotes } from '~/server/api/v1/notes'
import { OPENAPI_SCHEMAS, openApiDocument } from '~/server/api/v1/openapi'
import { handleProgress } from '~/server/api/v1/progress'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { hashPassword } from '~/server/passwords'
import { API_READ_LIMIT } from '~/server/rate-limit'
import { saveBatch } from '~/server/sync/store'
import { createUser } from '~/server/users'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { NotePage } from '~/shared/notes/format'
import { apiReader, get, origin } from '../../../../support/server/api'
import { readyAudiobook, readyEbook } from '../../../../support/server/audiobooks'
import { it, raw } from '../../../../support/server/db-test'
import { fillPace } from '../../../../support/server/pace'
import { turnOnTwoStep } from '../../../../support/server/two-step'

/**
 * Every endpoint the OpenAPI document describes, called as a reader with something of each kind, its answer parsed
 * with the schema the document names for that status. The schemas are strict, so an answer with a field the document
 * lacks fails here, as does one missing a field the document promises.
 */

afterAll(async () => {
  await closeDb()
})

const PASSWORD = 'a long enough passphrase for tests'
const CHEAP = { memory: 1024, passes: 1, parallelism: 1 }
const AT = Date.parse('2026-11-30T10:00:00Z')

const doc = openApiDocument()

const at = (value: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>(
    (node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined),
    value,
  )

/** The node a `$ref` points at, or the node itself when it isn't one. */
const resolved = (node: unknown): unknown => {
  const ref = at(node, '$ref')
  return typeof ref === 'string' ? at(doc, ...ref.slice(2).split('/')) : node
}

/** Parses `response`'s body with the schema the document names for its path, method and status. */
async function parsed(path: string, method: 'get' | 'post', response: Response): Promise<unknown> {
  const described = resolved(at(doc, 'paths', path, method, 'responses', String(response.status)))
  const ref = at(described, 'content', 'application/json', 'schema', '$ref')
  expect(ref, `${method} ${path} ${response.status} names no schema`).toEqual(expect.any(String))
  const schema = OPENAPI_SCHEMAS[String(ref).split('/').at(-1) ?? '']
  expect(schema, String(ref)).toBeDefined()
  return schema?.parse(await response.json())
}

const PAGE: NotePage = {
  version: 1,
  strokes: [
    { tool: 'pen', color: 'ink', width: 'fine', points: [10, 20, 50, 30, 40, 60] },
    { tool: 'highlighter', color: 'yellow', width: 'bold', points: [1, 2, 3] },
  ],
}

/** A reader with a book, an article, an audiobook, places, highlights, cards and a note: something of each kind. */
async function seededReader() {
  const reader = await apiReader('read')
  const userId = reader.user.id
  const mine = await readyEbook(raw, userId, { title: 'Mine', chapters: ['Chapter one', 'Chapter two'] })
  await readyEbook(raw, userId, { title: 'Saved', articleUrl: 'https://example.test/post' })
  await readyAudiobook(raw, userId)
  await saveBatch(getDb(), userId, 'Laptop', {
    reading: [
      { ref: refFor('pride-and-prejudice'), chapter: 'chapter-3', page: 2, at: AT },
      { ref: refFor(privateBookSlug(mine)), chapter: 'one', page: 1, at: AT + 60_000 },
    ],
    listening: [],
    settings: null,
  })
  await raw`
    insert into highlights
      (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color, note, tags)
    values
      (${userId}, 'pride-and-prejudice', 'chapter-1', 1, 0, 4, 'It is', '', '', 'blue', 'A note', '{quotes}'),
      (${userId}, 'gone-book', 'chapter-1', 1, 0, 4, 'Gone', '', '', 'yellow', null, '{}')`
  await raw`
    insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 1, 'Who?', 'Elizabeth', 'flashcards'),
      (${userId}, 'gone-book', 'chapter-1', 1, 'Gone?', 'Yes', 'flashcards')`
  const [note] = await raw<
    { id: string }[]
  >`insert into notes (user_id, title) values (${userId}, 'Ideas') returning id`
  await raw`insert into note_pages (note_id, position, page) values (${note?.id ?? ''}, 0, ${raw.json(PAGE as never)})`
  return { ...reader, mine, noteId: note?.id ?? '' }
}

describe('the answers, against the OpenAPI document', () => {
  it('lists books, gives one with its chapters, and refuses one that isn’t there', async () => {
    const { token, mine } = await seededReader()
    const books = await parsed('/api/v1/books', 'get', await handleBooks(get('/api/v1/books', { bearer: token })))
    expect(at(books, 'items')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'book', source: 'mine', place: expect.any(Object) }),
        expect.objectContaining({ kind: 'article', articleUrl: 'https://example.test/post' }),
        expect.objectContaining({ kind: 'audiobook' }),
        expect.objectContaining({ book: 'pride-and-prejudice', source: 'catalogue', highlights: 1, cards: 1 }),
      ]),
    )
    for (const slug of [privateBookSlug(mine), 'pride-and-prejudice']) {
      const book = await handleBook(get(`/api/v1/books/${slug}`, { bearer: token }), slug)
      expect(at(await parsed('/api/v1/books/{book}', 'get', book), 'chapters')).not.toEqual([])
    }
    const missing = await handleBook(get('/api/v1/books/no-such-book', { bearer: token }), 'no-such-book')
    expect(await parsed('/api/v1/books/{book}', 'get', missing)).toEqual({ error: 'not_found' })
  })

  it('gives progress, highlights, cards and notes, and a note with its pages', async () => {
    const { token, noteId } = await seededReader()
    const progress = await handleProgress(get('/api/v1/progress', { bearer: token }))
    expect(at(await parsed('/api/v1/progress', 'get', progress), 'items')).toHaveLength(2)
    const highlights = await handleHighlights(get('/api/v1/highlights?limit=1', { bearer: token }))
    const firstPage = await parsed('/api/v1/highlights', 'get', highlights)
    expect(at(firstPage, 'next')).toEqual(expect.any(String))
    const rest = await handleHighlights(
      get(`/api/v1/highlights?cursor=${String(at(firstPage, 'next'))}`, { bearer: token }),
    )
    expect(at(await parsed('/api/v1/highlights', 'get', rest), 'items')).toHaveLength(1)
    const cards = await handleCards(get('/api/v1/cards', { bearer: token }))
    expect(at(await parsed('/api/v1/cards', 'get', cards), 'items')).toHaveLength(2)
    const notes = await handleNotes(get('/api/v1/notes', { bearer: token }))
    expect(at(await parsed('/api/v1/notes', 'get', notes), 'items')).toHaveLength(1)
    const note = await handleNote(get(`/api/v1/notes/${noteId}`, { bearer: token }), noteId)
    expect(at(await parsed('/api/v1/notes/{id}', 'get', note), 'pages')).toEqual([{ ...PAGE, template: 'grid' }])
  })

  it('refuses a bad query, no token, and a reader over the pacing limit, as the document says', async () => {
    const { user, token } = await seededReader()
    const invalid = await handleProgress(get('/api/v1/progress?limit=5', { bearer: token }))
    expect(await parsed('/api/v1/progress', 'get', invalid)).toEqual({ error: 'invalid' })
    const signedOut = await handleCards(get('/api/v1/cards'))
    expect(signedOut.headers.get('www-authenticate')).toBe('Bearer')
    expect(await parsed('/api/v1/cards', 'get', signedOut)).toEqual({ error: 'signed_out' })
    await fillPace('api-read', String(user.id), API_READ_LIMIT.max)
    const limited = await handleNotes(get('/api/v1/notes', { bearer: token }))
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
    expect(await parsed('/api/v1/notes', 'get', limited)).toEqual({ error: 'limited', retryAt: expect.any(String) })
  })
})

describe('the token endpoints, against the OpenAPI document', () => {
  const post = (path: string, body: unknown, bearer?: string) =>
    new Request(`${origin}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
    })

  it('makes a token, lists it, refuses a read token ending another, and ends itself', async () => {
    await createUser(getDb(), 'ann', await hashPassword(PASSWORD, CHEAP), 'member')
    const made = await handleTokenCreate(post('/api/tokens', { username: 'ann', password: PASSWORD, name: 'Script' }))
    const created = await parsed('/api/tokens', 'post', made)
    const token = String(at(created, 'token'))
    const wrong = await handleTokenCreate(post('/api/tokens', { username: 'ann', password: 'not it' }))
    expect(await parsed('/api/tokens', 'post', wrong)).toEqual({ error: 'invalid_credentials' })

    const { id: userId } = await createUser(getDb(), 'bob', await hashPassword(PASSWORD, CHEAP), 'member')
    await turnOnTwoStep(getDb(), userId)
    const alone = await handleTokenCreate(post('/api/tokens', { username: 'bob', password: PASSWORD }))
    expect(await parsed('/api/tokens', 'post', alone)).toEqual({ error: 'code_required' })

    const listed = await parsed('/api/tokens', 'get', await handleTokenList(get('/api/tokens', { bearer: token })))
    expect(at(listed, 'tokens')).toEqual([expect.objectContaining({ name: 'Script', scope: 'read', current: true })])

    const otherId = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
    const refused = await handleTokenRevoke(post(`/api/tokens/${otherId}`, { intent: 'revoke' }, token), otherId)
    expect(await parsed('/api/tokens/{id}', 'post', refused)).toEqual({ error: 'insufficient_scope' })
    const revoked = await handleTokenRevoke(post('/api/tokens/current', { intent: 'revoke' }, token), 'current')
    expect(await parsed('/api/tokens/{id}', 'post', revoked)).toEqual({ revoked: true })
  })
})
