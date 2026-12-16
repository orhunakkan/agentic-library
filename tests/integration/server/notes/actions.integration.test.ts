import { readFileSync } from 'node:fs'
import { afterAll, describe, expect } from 'vitest'
import { sessionCookieName } from '~/server/auth'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { createHighlight } from '~/server/highlights/store'
import {
  handleNoteChange,
  handleNoteCreate,
  handleNoteDelete,
  handleNoteRead,
  handleNotesPageColor,
} from '~/server/notes/actions'
import { getLink } from '~/server/notes/links'
import { getNotesPageColor } from '~/server/notes/store'
import { NOTE_SAVE_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { openingAt, pageAnchor } from '~/shared/bookmarks/bookmarks'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { ChapterBook } from '~/shared/content/schema'
import { bookPages } from '~/shared/highlights/page-text'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { NotePage } from '~/shared/notes/format'
import {
  MAX_NOTE_PAGES_PER_USER,
  MAX_NOTES_PER_USER,
  MAX_PAGES_PER_NOTE,
  NOTE_REQUEST_MAX_BYTES,
} from '~/shared/notes/limits'
import { it, raw } from '../../../support/server/db-test'
import { signedInReader } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = sessionCookieName()
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

const signedIn = () => signedInReader(db())

const pageWith = (x: number): NotePage => ({
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'medium', points: [x, 10, 50, x + 5, 20, 60] }],
})

function request(method: 'GET' | 'POST', path: string, cookie: string | null, body?: unknown) {
  const headers: Record<string, string> = { origin, ...(cookie ? { cookie } : {}) }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return new Request(`${origin}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

/** A page entry with a fresh id. */
const entry = (page: NotePage) => ({ id: crypto.randomUUID(), page })

const create = (cookie: string | null, body: unknown = { pages: [entry(pageWith(1))] }) =>
  handleNoteCreate(request('POST', '/account/notes', cookie, body))
const read = (cookie: string | null, id: string, query = '') =>
  handleNoteRead(request('GET', `/account/notes/${id}/page${query}`, cookie), id)
const change = (cookie: string | null, id: string, body: unknown) =>
  handleNoteChange(request('POST', `/account/notes/${id}`, cookie, body), id)
const remove = (cookie: string | null, id: string) =>
  handleNoteDelete(request('POST', `/account/notes/${id}/delete`, cookie), id)
const pageColor = (cookie: string | null, body: unknown) =>
  handleNotesPageColor(request('POST', '/account/notes/page-color', cookie, body))

const json = async (response: Response) => [response.status, await response.json()]

/** Makes a note from `pages` and answers its id, revision and page ids. */
async function created(cookie: string, pages = [entry(pageWith(1))], title?: string) {
  const response = await create(cookie, { pages, ...(title === undefined ? {} : { title }) })
  expect(response.status).toBe(201)
  const answer = (await response.json()) as { id: string; revision: number }
  return { ...answer, pageIds: pages.map((page) => page.id) }
}

/** The ids of a note's pages, in order, as a read answers them. */
const pageIdsOf = async (cookie: string, id: string) =>
  ((await (await read(cookie, id)).json()) as { pages: { id: string }[] }).pages.map((page) => page.id)

describe('the notes endpoints', () => {
  it('create, read, save, rename and delete a note', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie, [entry(pageWith(1))], 'Sketches')
    expect(note).toEqual({ id: expect.any(String), revision: 1, existed: false, pageIds: [expect.any(String)] })
    const [pageId] = note.pageIds

    const opened = await read(cookie, note.id)
    expect(opened.status).toBe(200)
    expect(opened.headers.get('cache-control')).toBe('private, no-store')
    expect(await opened.json()).toEqual({
      title: 'Sketches',
      pages: [{ id: pageId, page: pageWith(1) }],
      revision: 1,
      updatedAt: expect.any(String),
    })

    expect(await json(await change(cookie, note.id, { pageId, page: pageWith(2), revision: 1 }))).toEqual([
      200,
      { revision: 2 },
    ])
    expect(await json(await change(cookie, note.id, { title: 'Renamed' }))).toEqual([200, { revision: 2 }])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({
      title: 'Renamed',
      pages: [{ id: pageId, page: pageWith(2) }],
      revision: 2,
    })
    expect(await json(await change(cookie, note.id, { title: '' }))).toEqual([200, { revision: 2 }])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({ title: null })

    const deleted = await remove(cookie, note.id)
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    expect(await json(await read(cookie, note.id))).toEqual([404, { error: 'not_found' }])
  })

  it('make a note of several pages, save one, and read every page or the first alone', async () => {
    const { cookie } = await signedIn()
    const pages = [entry(pageWith(1)), entry({ version: 1, strokes: [] }), entry(pageWith(3))]
    const note = await created(cookie, pages)
    expect(await json(await change(cookie, note.id, { pageId: pages[1]?.id, page: pageWith(2), revision: 1 }))).toEqual(
      [200, { revision: 2 }],
    )
    const everyPage = [pages[0], { id: pages[1]?.id, page: pageWith(2) }, pages[2]]
    expect(await (await read(cookie, note.id)).json()).toMatchObject({ pages: everyPage, revision: 2 })
    expect(await (await read(cookie, note.id, '?first')).json()).toEqual({
      title: null,
      pages: [pages[0]],
      revision: 2,
      updatedAt: expect.any(String),
    })
  })

  it('set the page list: move, delete and add pages, each on the revision before', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie, [entry(pageWith(1)), entry(pageWith(2))])
    const [first, second] = note.pageIds
    const added = crypto.randomUUID()
    expect(await json(await change(cookie, note.id, { pages: [second, first], revision: 1 }))).toEqual([
      200,
      { revision: 2 },
    ])
    expect(await json(await change(cookie, note.id, { pages: [second, added], revision: 2 }))).toEqual([
      200,
      { revision: 3 },
    ])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({
      pages: [
        { id: second, page: pageWith(2) },
        { id: added, page: { version: 1, strokes: [] } },
      ],
      revision: 3,
    })
    expect(await json(await change(cookie, note.id, { pages: [added], revision: 2 }))).toEqual([
      409,
      { error: 'conflict' },
    ])
  })

  it("save the release before's body, a page with no id, to the note's first page", async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie, [entry(pageWith(1)), entry(pageWith(2))])
    expect(await json(await change(cookie, note.id, { page: pageWith(5), revision: 1 }))).toEqual([
      200,
      { revision: 2 },
    ])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({
      pages: [
        { id: note.pageIds[0], page: pageWith(5) },
        { id: note.pageIds[1], page: pageWith(2) },
      ],
    })
  })

  it("refuse a page the note doesn't have, and another note's page, with 400", async () => {
    const { cookie } = await signedIn()
    const [mine, other] = [await created(cookie), await created(cookie)]
    const [theirs] = other.pageIds
    for (const pageId of [crypto.randomUUID(), theirs]) {
      expect(await json(await change(cookie, mine.id, { pageId, page: pageWith(9), revision: 1 }))).toEqual([
        400,
        { error: 'invalid' },
      ])
    }
    expect(await json(await change(cookie, mine.id, { pages: [mine.pageIds[0], theirs], revision: 1 }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await json(await create(cookie, { pages: [{ id: theirs, page: pageWith(9) }] }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await pageIdsOf(cookie, mine.id)).toEqual(mine.pageIds)
    expect(await pageIdsOf(cookie, other.id)).toEqual(other.pageIds)
  })

  it('refuse a note of 51 pages, and an empty page list, with 400', async () => {
    const { cookie } = await signedIn()
    const tooMany = Array.from({ length: MAX_PAGES_PER_NOTE + 1 }, () => entry(pageWith(1)))
    expect(await json(await create(cookie, { pages: tooMany }))).toEqual([400, { error: 'invalid' }])
    const note = await created(cookie)
    const ids = tooMany.map((page) => page.id)
    expect(await json(await change(cookie, note.id, { pages: ids, revision: 1 }))).toEqual([400, { error: 'invalid' }])
    expect(await json(await change(cookie, note.id, { pages: [], revision: 1 }))).toEqual([400, { error: 'invalid' }])
  })

  it('answers the note it already made when a create with the same id comes again, and refuses another account’s id', async () => {
    const { cookie } = await signedIn()
    const other = await signedIn()
    const chosen = '6f1c0000-0000-4000-8000-0000000000c2'
    expect(await json(await create(cookie, { id: chosen, pages: [entry(pageWith(1))] }))).toEqual([
      201,
      { id: chosen, revision: 1, existed: false },
    ])
    expect(await json(await create(cookie, { id: chosen, pages: [entry(pageWith(2))] }))).toEqual([
      200,
      { id: chosen, revision: 1, existed: true },
    ])
    expect(await json(await create(other.cookie, { id: chosen, pages: [entry(pageWith(3))] }))).toEqual([
      409,
      { error: 'conflict' },
    ])
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })

  it('refuses a save based on a stale revision with 409, and keeps the newer page', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie)
    const [pageId] = note.pageIds
    await change(cookie, note.id, { pageId, page: pageWith(2), revision: 1 })
    expect(await json(await change(cookie, note.id, { pageId, page: pageWith(3), revision: 1 }))).toEqual([
      409,
      { error: 'conflict' },
    ])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({
      pages: [{ id: pageId, page: pageWith(2) }],
      revision: 2,
    })
  })

  it('refuses a note past 1,000 with 409 quota', async () => {
    const { user, cookie } = await signedIn()
    await raw`insert into notes (user_id) select ${user.id} from generate_series(1, ${MAX_NOTES_PER_USER})`
    expect(await json(await create(cookie))).toEqual([409, { error: 'quota', scope: 'notes', max: MAX_NOTES_PER_USER }])
  })

  it('refuses a note or a page that would take the account past 2,000 pages with 409 quota', async () => {
    const { user, cookie } = await signedIn()
    const note = await created(cookie)
    const notes = await raw<{ id: string }[]>`
      insert into notes (user_id)
      select ${user.id} from generate_series(1, ${MAX_NOTE_PAGES_PER_USER / MAX_PAGES_PER_NOTE - 1}) returning id`
    await raw`
      insert into note_pages (note_id, position, page)
      select note.id, n, '{"version":1,"strokes":[]}'::jsonb
      from unnest(${notes.map((filler) => filler.id)}::uuid[]) as note (id), generate_series(0, ${MAX_PAGES_PER_NOTE - 1}) n`
    await raw`
      insert into note_pages (note_id, position, page)
      select ${notes[0]?.id ?? ''}, n, '{"version":1,"strokes":[]}'::jsonb
      from generate_series(${MAX_PAGES_PER_NOTE}::int, ${2 * MAX_PAGES_PER_NOTE - 2}::int) n`
    const quota = [409, { error: 'quota', scope: 'pages', max: MAX_NOTE_PAGES_PER_USER }]
    expect(await json(await create(cookie))).toEqual(quota)
    const withOneMore = { pages: [...note.pageIds, crypto.randomUUID()], revision: 1 }
    expect(await json(await change(cookie, note.id, withOneMore))).toEqual(quota)
  })

  it('reads a note with no page yet, made by the release before pages, as no pages, and gives it one on its old save', async () => {
    const { user, cookie } = await signedIn()
    const [made] = await raw<{ id: string }[]>`
      insert into notes (user_id, page) values (${user.id}, '{"version":1,"strokes":[]}'::jsonb) returning id`
    const id = made?.id ?? ''
    expect(await (await read(cookie, id)).json()).toMatchObject({ pages: [], revision: 1 })
    expect(await json(await change(cookie, id, { page: pageWith(1), revision: 1 }))).toEqual([200, { revision: 2 }])
    expect(await (await read(cookie, id)).json()).toMatchObject({
      pages: [{ id: expect.any(String), page: pageWith(1) }],
      revision: 2,
    })
    expect(await json(await change(cookie, id, { page: pageWith(2), revision: 1 }))).toEqual([
      409,
      { error: 'conflict' },
    ])
  })

  it('refuses an invalid body with 400 and one over 4 MB with 413', async () => {
    const { cookie } = await signedIn()
    expect(await json(await create(cookie, { pages: [entry({ version: 2, strokes: [] } as never)] }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await json(await create(cookie, 'not json'))).toEqual([400, { error: 'invalid' }])
    const note = await created(cookie)
    expect(await json(await change(cookie, note.id, { page: pageWith(1), revision: 'one' }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await json(await change(cookie, note.id, { title: 'x'.repeat(101) }))).toEqual([400, { error: 'invalid' }])
    const huge = JSON.stringify({ pages: [entry(pageWith(1))], title: 'x'.repeat(NOTE_REQUEST_MAX_BYTES) })
    expect(await json(await create(cookie, huge))).toEqual([413, { error: 'too_large' }])
  })

  it("answers 404 for another account's note, or one that doesn't exist, on read, save, rename and delete", async () => {
    const owner = await signedIn()
    const stranger = await signedIn()
    const note = await created(owner.cookie, [entry(pageWith(1))], 'Mine')
    const [pageId] = note.pageIds
    for (const id of [note.id, NOWHERE, 'not-a-uuid']) {
      expect(await json(await read(stranger.cookie, id))).toEqual([404, { error: 'not_found' }])
      expect(await json(await read(stranger.cookie, id, '?first'))).toEqual([404, { error: 'not_found' }])
      for (const body of [
        { pageId, page: pageWith(9), revision: 1 },
        { pages: [pageId], revision: 1 },
        { page: pageWith(9), revision: 1 },
      ]) {
        expect(await json(await change(stranger.cookie, id, body))).toEqual([404, { error: 'not_found' }])
      }
      expect(await json(await change(stranger.cookie, id, { title: 'Theirs' }))).toEqual([404, { error: 'not_found' }])
      expect(await json(await remove(stranger.cookie, id))).toEqual([404, { error: 'not_found' }])
    }
    expect(await (await read(owner.cookie, note.id)).json()).toMatchObject({ title: 'Mine', revision: 1 })
  })

  it('refuses a request that is signed out, or from another site', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie)
    expect(await json(await create(null))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await read(null, note.id))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await change(null, note.id, { title: 'X' }))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await remove(null, note.id))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await pageColor(null, { color: 'dark' }))).toEqual([401, { error: 'signed_out' }])
    const elsewhere = new Request(`${origin}/account/notes`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ pages: [entry(pageWith(1))] }),
    })
    expect((await handleNoteCreate(elsewhere)).status).toBe(403)
  })

  it('refuses the 121st save in a minute with when to retry', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie)
    const [pageId] = note.pageIds
    for (let revision = 1; revision < NOTE_SAVE_LIMIT.max; revision++) {
      const body = revision % 2 ? { pageId, page: pageWith(revision), revision } : { pages: [pageId], revision }
      expect((await change(cookie, note.id, body)).status).toBe(200)
    }
    const [status, body] = await json(
      await change(cookie, note.id, { pageId, page: pageWith(999), revision: NOTE_SAVE_LIMIT.max }),
    )
    expect(status).toBe(429)
    expect(body).toEqual({ error: 'limited', retryAt: expect.any(String) })
    expect(new Date(body.retryAt).getTime()).toBeGreaterThan(Date.now())
    expect(await (await read(cookie, note.id)).json()).toMatchObject({ revision: NOTE_SAVE_LIMIT.max })
    const [createStatus, createBody] = await json(await create(cookie))
    expect([createStatus, createBody.error]).toEqual([429, 'limited'])
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })

  it('saves the page colour as Auto, Light or Dark for the account, and refuses any other value', async () => {
    const { user, cookie } = await signedIn()
    const second = newSessionToken()
    await createSession(db(), { tokenHash: hashToken(second), userId: user.id, ip: null, userAgent: 'tablet' })
    const set = await pageColor(cookie, { color: 'dark' })
    expect(set.status).toBe(204)
    expect(await getNotesPageColor(db(), user.id)).toBe('dark')
    expect((await pageColor(`${cookieName}=${second}`, { color: 'light' })).status).toBe(204)
    expect(await getNotesPageColor(db(), user.id)).toBe('light')
    expect((await pageColor(cookie, { color: 'auto' })).status).toBe(204)
    expect(await getNotesPageColor(db(), user.id)).toBe('auto')
    expect(await json(await pageColor(cookie, { color: 'sepia' }))).toEqual([400, { error: 'invalid' }])
    expect(await getNotesPageColor(db(), user.id)).toBe('auto')
  })
})

describe('attaching a note to a book', () => {
  const pride = JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook
  const chapter6Page2 = bookPages(pride).find((p) => p.chapterSlug === 'chapter-6' && p.page === 2)
  if (!chapter6Page2) throw new Error('fixture page missing')
  const ON_PAGE = { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } }

  const createLinked = (cookie: string | null, link: unknown) =>
    create(cookie, { id: crypto.randomUUID(), pages: [entry(pageWith(1))], link })

  async function highlightIn(userId: number, book = 'pride-and-prejudice'): Promise<string> {
    const made = await createHighlight(db(), userId, refFor(book), {
      chapter: 'chapter-6',
      page: 2,
      start: 3,
      end: 15,
      exact: 'marked words',
      prefix: 'the ',
      suffix: ' and',
      color: 'green',
      style: 'fill',
      note: 'typed',
    })
    if (typeof made === 'string') throw new Error(made)
    return made.row.id
  }

  async function privateBook(userId: number): Promise<string> {
    const start = await startImport(
      db(),
      userId,
      { title: 'Drafts', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
      new Date(),
      DEFAULT_LIMITS,
    )
    if (!start.ok) throw new Error('could not start')
    await storeChapter(db(), userId, start.id, 0, { title: 'Only', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
    expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
    return privateBookSlug(start.id)
  }

  it('attaches a new note to a page with the server’s own anchor, as a bookmark is', async () => {
    const { user, cookie } = await signedIn()
    const [status, answer] = await json(await createLinked(cookie, ON_PAGE))
    expect([status, answer]).toEqual([201, { id: expect.any(String), revision: 1, existed: false }])
    expect(await getLink(db(), user.id, answer.id)).toEqual({
      noteId: answer.id,
      book: refFor('pride-and-prejudice'),
      kind: 'page',
      highlightId: null,
      chapter: 'chapter-6',
      page: 2,
      ...pageAnchor(chapter6Page2.text),
      stripHeight: null,
    })
  })

  it('attaches a new note to the reader’s highlight, copying its passage', async () => {
    const { user, cookie } = await signedIn()
    const highlightId = await highlightIn(user.id)
    const [status, answer] = await json(
      await createLinked(cookie, { book: 'pride-and-prejudice', highlight: highlightId }),
    )
    expect(status).toBe(201)
    expect(await getLink(db(), user.id, answer.id)).toEqual({
      noteId: answer.id,
      book: refFor('pride-and-prejudice'),
      kind: 'passage',
      highlightId,
      chapter: 'chapter-6',
      page: 2,
      start: 3,
      end: 15,
      exact: 'marked words',
      prefix: 'the ',
      suffix: ' and',
      stripHeight: null,
    })
  })

  it('refuses a second note on one highlight with the first note’s id, and stores nothing', async () => {
    const { user, cookie } = await signedIn()
    const highlight = { book: 'pride-and-prejudice', highlight: await highlightIn(user.id) }
    const [, first] = await json(await createLinked(cookie, highlight))
    expect(await json(await createLinked(cookie, highlight))).toEqual([409, { error: 'linked', noteId: first.id }])
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })

  it('refuses another reader’s highlight or book, a highlight in another book, and a page not in the book', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const alicesHighlight = await highlightIn(alice.user.id)
    const codeHighlight = await highlightIn(bob.user.id, 'fixture-code-book')
    const alicesBook = await privateBook(alice.user.id)
    const refusals: [unknown, number, string][] = [
      [{ book: 'pride-and-prejudice', highlight: alicesHighlight }, 404, 'not_found'],
      [{ book: 'pride-and-prejudice', highlight: codeHighlight }, 404, 'not_found'],
      [{ book: alicesBook, position: { chapter: 'only', page: 1 } }, 404, 'not_found'],
      [{ book: 'no-such-book', position: { chapter: 'chapter-1', page: 1 } }, 404, 'not_found'],
      [{ book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 99 } }, 400, 'invalid'],
      [{ book: 'pride-and-prejudice', position: { printedPage: 2 } }, 400, 'invalid'],
      [{ book: 'pride-and-prejudice', text: 'trust me' }, 400, 'invalid'],
    ]
    for (const [link, status, error] of refusals) {
      expect([link, await json(await createLinked(bob.cookie, link))]).toEqual([link, [status, { error }]])
    }
    expect(await raw`select 1 from notes`).toHaveLength(0)
    expect(
      (await createLinked(alice.cookie, { book: alicesBook, position: { chapter: 'only', page: 1 } })).status,
    ).toBe(201)
  })

  it('shows a new note in the text below the paragraph named, and refuses words the page doesn’t have there', async () => {
    const { user, cookie } = await signedIn()
    const anchor = openingAt(chapter6Page2.text, 400)
    if (!anchor) throw new Error('no text there')
    const from = { offset: anchor.start, opening: anchor.exact }
    const [status, answer] = await json(await createLinked(cookie, { ...ON_PAGE, from }))
    expect(status).toBe(201)
    expect(await getLink(db(), user.id, answer.id)).toEqual({
      noteId: answer.id,
      book: refFor('pride-and-prejudice'),
      kind: 'page',
      highlightId: null,
      chapter: 'chapter-6',
      page: 2,
      ...anchor,
      stripHeight: 300,
    })
    for (const wrong of [
      { ...from, opening: 'Words that were here before' },
      { ...from, offset: from.offset + 1 },
      { ...from, offset: 1_000_000 },
    ]) {
      expect(await json(await createLinked(cookie, { ...ON_PAGE, from: wrong }))).toEqual([404, { error: 'not_found' }])
    }
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })

  it('moves a note to another page, into the text, and to a highlight unless that has a note', async () => {
    const { user, cookie } = await signedIn()
    const [, note] = await json(await create(cookie, { pages: [entry(pageWith(1))] }))
    expect(await json(await change(cookie, note.id, { link: ON_PAGE }))).toEqual([200, { revision: 1 }])
    expect(await getLink(db(), user.id, note.id)).toMatchObject({ chapter: 'chapter-6', page: 2, stripHeight: null })
    const anchor = openingAt(chapter6Page2.text, 400)
    const from = { offset: anchor?.start, opening: anchor?.exact }
    expect(await json(await change(cookie, note.id, { link: { ...ON_PAGE, from } }))).toEqual([200, { revision: 1 }])
    expect(await getLink(db(), user.id, note.id)).toMatchObject({ start: anchor?.start, stripHeight: 300 })

    const highlight = { book: 'pride-and-prejudice', highlight: await highlightIn(user.id) }
    const [, holder] = await json(await createLinked(cookie, highlight))
    expect(await json(await change(cookie, note.id, { link: highlight }))).toEqual([
      409,
      { error: 'linked', noteId: holder.id },
    ])
    expect(await getLink(db(), user.id, note.id)).toMatchObject({ kind: 'page', stripHeight: 300 })
  })

  it('refuses to move another reader’s note, or to another’s highlight, a page not there or words that changed', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const [, alices] = await json(await createLinked(alice.cookie, ON_PAGE))
    const [, bobs] = await json(await create(bob.cookie, { pages: [entry(pageWith(1))] }))
    const alicesHighlight = { book: 'pride-and-prejudice', highlight: await highlightIn(alice.user.id) }
    const away = { ...ON_PAGE, position: { chapter: 'chapter-6', page: 99 } }
    const changed = { ...ON_PAGE, from: { offset: 0, opening: 'Words that were here before' } }
    expect(await json(await change(bob.cookie, alices.id, { link: ON_PAGE }))).toEqual([404, { error: 'not_found' }])
    expect(await json(await change(bob.cookie, bobs.id, { link: alicesHighlight }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await json(await change(bob.cookie, bobs.id, { link: away }))).toEqual([400, { error: 'invalid' }])
    expect(await json(await change(bob.cookie, bobs.id, { link: changed }))).toEqual([404, { error: 'not_found' }])
    expect(await getLink(db(), bob.user.id, bobs.id)).toBeNull()
    expect(await getLink(db(), alice.user.id, alices.id)).not.toBeNull()
  })

  it('detaches a note and keeps it, answering its revision; another reader’s note is not found', async () => {
    const owner = await signedIn()
    const stranger = await signedIn()
    const [, note] = await json(await createLinked(owner.cookie, ON_PAGE))
    expect(await json(await change(stranger.cookie, note.id, { link: null }))).toEqual([404, { error: 'not_found' }])
    expect(await getLink(db(), owner.user.id, note.id)).not.toBeNull()
    expect(await json(await change(owner.cookie, note.id, { link: null }))).toEqual([200, { revision: 1 }])
    expect(await getLink(db(), owner.user.id, note.id)).toBeNull()
    expect(await json(await change(owner.cookie, note.id, { link: null }))).toEqual([200, { revision: 1 }])
    expect(await raw`select 1 from notes`).toHaveLength(1)
    expect(await json(await change(owner.cookie, NOWHERE, { link: null }))).toEqual([404, { error: 'not_found' }])
  })
})
