import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, vi } from 'vitest'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { newReader, signedInReader } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})
/** Watched, so a test can see that an export looks a book's details up only when a citation is asked for. */
vi.mock('~/server/highlights/sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/highlights/sources')>()
  return { exportSources: vi.fn(actual.exportSources) }
})
/** Pushing to Readwise is the schedule's own test's; here, only that each write asks for one. */
vi.mock('~/server/readwise/schedule', () => ({ scheduleReadwisePush: vi.fn(), catchUpReadwise: vi.fn() }))
/** Sending webhooks is its own schedule's test's; here, only that each change asks for it. */
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

import { highlightsData } from '~/server/api/v1/highlights'
import { type BookRef, refFor, slugOf } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleChange, handleCreate, handleHighlightsForm } from '~/server/highlights/actions'
import { handleExport, handleExportAll } from '~/server/highlights/export'
import { handleOpen } from '~/server/highlights/open'
import { highlightsPageState } from '~/server/highlights/page'
import { bookHighlightsState } from '~/server/highlights/read'
import { highlightsFor } from '~/server/highlights/resolve'
import { exportSources } from '~/server/highlights/sources'
import {
  bookSummaries,
  createHighlight,
  deleteForBook,
  deleteHighlight,
  getHighlight,
  listForBook,
  listForSearch,
  type NewHighlight,
  tagsInUse,
  updateHighlight,
} from '~/server/highlights/store'
import { catchUpReadwise, scheduleReadwisePush } from '~/server/readwise/schedule'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { nudgeWebhooks } from '~/server/webhooks/schedule'
import type { ChapterBook } from '~/shared/content/schema'
import type { HighlightFilter } from '~/shared/highlights/filter'
import type { HighlightView } from '~/shared/highlights/group'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '~/shared/highlights/limits'
import { bookPages } from '~/shared/highlights/page-text'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

/** A plain member: no grant and no subscription, so the limits here are every account's. */
const newUser = () => newReader(db())

const PRIDE: BookRef = refFor('pride-and-prejudice')
const CODE_BOOK: BookRef = refFor('fixture-code-book')

const row = (over: Partial<NewHighlight> = {}): NewHighlight => ({
  chapter: 'chapter-6',
  page: 2,
  start: 10,
  end: 20,
  exact: 'a function',
  prefix: 'before ',
  suffix: ' after',
  color: 'yellow',
  style: 'fill',
  note: null,
  ...over,
})

async function created(userId: number, book: BookRef, over: Partial<NewHighlight> = {}) {
  const result = await createHighlight(db(), userId, book, row(over))
  if (typeof result === 'string') throw new Error(result)
  return result.row
}

async function privateBook(userId: number): Promise<BookRef> {
  const start = await startImport(
    db(),
    userId,
    {
      title: 'Notes',
      author: 'Ada',
      language: 'en',
      details: NO_DETAILS,
      chapterCount: 1,
    },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Only', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return privateRef(start.id)
}

describe('the highlights table', () => {
  it('belongs to exactly one book, and refuses out-of-range values', async () => {
    const user = await newUser()
    const insert = (slug: string | null, bookId: string | null, exact = 'x', start = 0, end = 1) =>
      raw`insert into highlights (user_id, book_slug, user_book_id, page, start_offset, end_offset, exact, color)
          values (${user.id}, ${slug}, ${bookId}, 1, ${start}, ${end}, ${exact}, 'yellow')`
    await expect(insert(null, null)).rejects.toThrow(/check/)
    const book = await privateBook(user.id)
    await expect(insert('pride-and-prejudice', book.userBookId)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, '')).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, 'x', 5, 5)).rejects.toThrow(/check/)
    await insert('pride-and-prejudice', null)
    await insert(null, book.userBookId)
  })
})

describe('the store', () => {
  it('creates, lists, updates and deletes, scoped by user and book', async () => {
    const user = await newUser()
    const first = await created(user.id, PRIDE)
    expect(first).toMatchObject({ chapter: 'chapter-6', page: 2, start: 10, end: 20, exact: 'a function', note: null })
    await created(user.id, CODE_BOOK)
    expect((await listForBook(db(), user.id, PRIDE)).map((h) => h.id)).toEqual([first.id])

    const noted = await updateHighlight(db(), user.id, first.id, { note: 'Remember this.' })
    expect(noted).toMatchObject({ note: 'Remember this.', color: 'yellow', book: PRIDE })
    expect(noted && noted.updatedAt >= first.updatedAt).toBe(true)
    expect(await updateHighlight(db(), user.id, first.id, { color: 'green' })).toMatchObject({
      color: 'green',
      note: 'Remember this.',
    })
    expect(await updateHighlight(db(), user.id, first.id, { note: null })).toMatchObject({ color: 'green', note: null })
    expect(await updateHighlight(db(), user.id, first.id, {})).toBeNull()
    expect(await updateHighlight(db(), user.id, first.id, { tags: ['a', 'b'] })).toMatchObject({
      tags: ['a', 'b'],
      color: 'green',
    })
    expect(await getHighlight(db(), user.id, first.id)).toMatchObject({ id: first.id, book: PRIDE })

    expect(await deleteHighlight(db(), user.id, first.id)).toBe(true)
    expect(await deleteHighlight(db(), user.id, first.id)).toBe(false)
    expect(await getHighlight(db(), user.id, first.id)).toBeNull()
    expect(await getHighlight(db(), user.id, 'not-a-uuid')).toBeNull()
  })

  it('never lets another user read, change or delete a highlight, or highlight their private book', async () => {
    const alice = await newUser()
    const bob = await newUser()
    const mine = await created(alice.id, PRIDE)
    expect(await listForBook(db(), bob.id, PRIDE)).toEqual([])
    expect(await getHighlight(db(), bob.id, mine.id)).toBeNull()
    expect(await updateHighlight(db(), bob.id, mine.id, { note: 'Bob was here' })).toBeNull()
    expect(await deleteHighlight(db(), bob.id, mine.id)).toBe(false)
    expect(await deleteForBook(db(), bob.id, PRIDE)).toBe(0)

    const book = await privateBook(alice.id)
    expect(await createHighlight(db(), bob.id, book, row())).toBe('missing')
    await created(alice.id, book)
    expect(await listForBook(db(), bob.id, book)).toEqual([])
    expect(await getHighlight(db(), alice.id, mine.id)).toMatchObject({ note: null })
  })

  it('creates with the id it is given, and answers the row already there when that id comes again', async () => {
    const user = await newUser()
    const id = '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b'
    const first = await createHighlight(db(), user.id, PRIDE, { ...row(), id })
    expect(first).toMatchObject({ created: true, row: { id } })
    const again = await createHighlight(db(), user.id, PRIDE, { ...row({ color: 'pink' }), id })
    expect(again).toMatchObject({ created: false, row: { id, color: 'yellow' } })
    expect(await listForBook(db(), user.id, PRIDE)).toHaveLength(1)
  })

  it('refuses an id another reader or another book already holds, and never answers that row', async () => {
    const owner = await newUser()
    const other = await newUser()
    const id = '1c7a4d2f-3b5e-4f90-8b2c-4d6e8f0a2b3c'
    await createHighlight(db(), owner.id, PRIDE, { ...row({ note: 'Private.' }), id })
    expect(await createHighlight(db(), other.id, PRIDE, { ...row(), id })).toBe('taken')
    expect(await createHighlight(db(), owner.id, CODE_BOOK, { ...row(), id })).toBe('taken')
    expect(await listForBook(db(), other.id, PRIDE)).toEqual([])
    expect(await listForBook(db(), owner.id, CODE_BOOK)).toEqual([])
    expect(await getHighlight(db(), owner.id, id)).toMatchObject({ note: 'Private.', book: PRIDE })
  })

  it('refuses a highlight on a private book that is still uploading', async () => {
    const user = await newUser()
    const start = await startImport(
      db(),
      user.id,
      {
        title: 'N',
        author: 'A',
        language: 'en',
        details: NO_DETAILS,
        chapterCount: 1,
      },
      new Date(),
      DEFAULT_LIMITS,
    )
    if (!start.ok) throw new Error('could not start')
    expect(await createHighlight(db(), user.id, privateRef(start.id), row())).toBe('missing')
  })

  it('deletes a private book’s highlights with the book, and every highlight with the user', async () => {
    const user = await newUser()
    const book = await privateBook(user.id)
    await created(user.id, book)
    await created(user.id, PRIDE)
    expect(await deleteBook(db(), user.id, book.userBookId as string)).toBe(true)
    expect(await raw`select 1 from highlights`).toHaveLength(1)
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from highlights`).toHaveLength(0)
  })

  it('deletes every highlight in one book only', async () => {
    const user = await newUser()
    await created(user.id, PRIDE)
    await created(user.id, PRIDE)
    await created(user.id, CODE_BOOK)
    expect(await deleteForBook(db(), user.id, PRIDE)).toBe(2)
    expect(await listForBook(db(), user.id, CODE_BOOK)).toHaveLength(1)
  })

  it('summarises each book, most recently changed first', async () => {
    const user = await newUser()
    const book = await privateBook(user.id)
    await created(user.id, PRIDE, { note: 'one' })
    await created(user.id, PRIDE)
    await created(user.id, book)
    const later = await created(user.id, CODE_BOOK)
    await raw`update highlights set updated_at = now() + interval '1 minute' where id = ${later.id}`
    const summaries = await bookSummaries(db(), user.id)
    expect(summaries.map((s) => [s.book.slug ?? s.book.userBookId, s.highlights, s.notes])).toEqual([
      ['fixture-code-book', 1, 0],
      [book.userBookId, 1, 0],
      ['pride-and-prejudice', 2, 1],
    ])
    expect(await bookSummaries(db(), (await newUser()).id)).toEqual([])
  })
})

describe('the rows to search (listForSearch)', () => {
  it('lists only the reader’s own, newest changed first, with colour and note applied in SQL', async () => {
    const [user, other] = [await newUser(), await newUser()]
    const book = await privateBook(user.id)
    const first = await created(user.id, PRIDE, { exact: 'one', color: 'yellow', note: 'a note' })
    const second = await created(user.id, CODE_BOOK, { exact: 'two', color: 'green' })
    await created(user.id, book, { exact: 'three', color: 'green', note: 'another' })
    await created(other.id, PRIDE, { exact: 'not mine', color: 'green', note: 'theirs' })
    await raw`update highlights set updated_at = now() + interval '2 minutes' where id = ${second.id}`
    await raw`update highlights set updated_at = now() + interval '1 minute' where id = ${first.id}`
    const listed = async (filter: { color?: 'green'; noted?: true }) =>
      (await listForSearch(db(), user.id, filter)).map((h) => [h.exact, h.book.slug ?? h.book.userBookId])

    expect(await listed({})).toEqual([
      ['two', 'fixture-code-book'],
      ['one', 'pride-and-prejudice'],
      ['three', book.userBookId],
    ])
    expect(await listed({ color: 'green' })).toEqual([
      ['two', 'fixture-code-book'],
      ['three', book.userBookId],
    ])
    expect(await listed({ noted: true })).toEqual([
      ['one', 'pride-and-prejudice'],
      ['three', book.userBookId],
    ])
    expect(await listed({ color: 'green', noted: true })).toEqual([['three', book.userBookId]])
    expect((await listForSearch(db(), user.id, {}))[1]).toMatchObject({
      id: first.id,
      color: 'yellow',
      note: 'a note',
      updatedAt: expect.any(Date),
    })
    expect(await listForSearch(db(), (await newUser()).id, {})).toEqual([])
  })

  it('narrows to one tag in SQL, and answers each row’s tags', async () => {
    const user = await newUser()
    await created(user.id, PRIDE, { exact: 'one', tags: ['stoicism', 'quotes'] })
    await created(user.id, CODE_BOOK, { exact: 'two', tags: ['stoicism'], color: 'green' })
    await created(user.id, PRIDE, { exact: 'three' })
    const listed = async (filter: { color?: 'green'; tag?: string }) =>
      (await listForSearch(db(), user.id, filter)).map((h) => [h.exact, h.tags]).sort()
    expect(await listed({ tag: 'stoicism' })).toEqual([
      ['one', ['stoicism', 'quotes']],
      ['two', ['stoicism']],
    ])
    expect(await listed({ tag: 'stoicism', color: 'green' })).toEqual([['two', ['stoicism']]])
    expect(await listed({ tag: 'stoic' })).toEqual([])
  })
})

describe('the tags in use (tagsInUse)', () => {
  it('counts the reader’s own tags across books, most used first, then by name', async () => {
    const [user, other] = [await newUser(), await newUser()]
    await created(user.id, PRIDE, { tags: ['quotes', 'stoicism'] })
    await created(user.id, CODE_BOOK, { tags: ['stoicism', 'later'] })
    await created(user.id, PRIDE, { tags: ['stoicism', 'later', 'art'] })
    await created(user.id, PRIDE)
    await created(other.id, PRIDE, { tags: ['theirs', 'stoicism'] })
    expect(await tagsInUse(db(), user.id)).toEqual([
      { tag: 'stoicism', count: 3 },
      { tag: 'later', count: 2 },
      { tag: 'art', count: 1 },
      { tag: 'quotes', count: 1 },
    ])
    expect(await tagsInUse(db(), (await newUser()).id)).toEqual([])
  })

  it('answers the 50 most used at most', async () => {
    const user = await newUser()
    const tags = Array.from({ length: 60 }, (_, i) => `t${String(i).padStart(2, '0')}`)
    for (let i = 0; i < tags.length; i += 10) await created(user.id, PRIDE, { tags: tags.slice(i, i + 10) })
    await created(user.id, PRIDE, { tags: ['t59'] })
    const used = await tagsInUse(db(), user.id)
    expect(used).toHaveLength(50)
    expect(used[0]).toEqual({ tag: 't59', count: 2 })
    expect(used.slice(1).map((t) => t.tag)).toEqual(tags.slice(0, 49))
  })
})

describe('a book’s highlights, resolved (highlightsFor)', () => {
  it('resolves them against the book, lists a removed catalogue book’s as missing, and finds nothing else', async () => {
    const [owner, other] = [await newUser(), await newUser()]
    await created(owner.id, PRIDE)
    const found = await highlightsFor(db(), owner.id, 'pride-and-prejudice')
    expect(found?.book).toEqual({
      slug: 'pride-and-prejudice',
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      removed: false,
    })
    expect(found?.highlights).toHaveLength(1)

    await created(owner.id, refFor('gone-book'))
    const gone = await highlightsFor(db(), owner.id, 'gone-book')
    expect(gone?.book).toEqual({
      slug: 'gone-book',
      title: 'A book no longer in the library',
      author: '',
      removed: true,
    })
    expect(gone?.highlights.map((h) => h.status)).toEqual(['missing'])
    expect(await highlightsFor(db(), other.id, 'gone-book')).toBeNull()

    const book = await privateBook(owner.id)
    await created(owner.id, book)
    expect((await highlightsFor(db(), owner.id, slugOf(book)))?.book.title).toBe('Notes')
    expect(await highlightsFor(db(), other.id, slugOf(book))).toBeNull()
  })
})

describe('the limits', () => {
  async function fill(userId: number, book: BookRef, n: number) {
    await raw`
      insert into highlights (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, color)
      select ${userId}, ${book.slug}, ${book.userBookId}, 'chapter-6', 1, 0, 1, 'x', 'yellow'
      from generate_series(1, ${n})`
  }

  it('allow 1,000 highlights per book, and two parallel creates can’t both take the last slot', async () => {
    const user = await newUser()
    await fill(user.id, PRIDE, MAX_HIGHLIGHTS_PER_BOOK - 1)
    const results = await Promise.all([
      createHighlight(db(), user.id, PRIDE, row()),
      createHighlight(db(), user.id, PRIDE, row()),
    ])
    expect(results.filter((r) => r === 'limit-book')).toHaveLength(1)
    expect(results.filter((r) => typeof r === 'object')).toHaveLength(1)
    expect(typeof (await createHighlight(db(), user.id, CODE_BOOK, row()))).toBe('object')
  })

  it('allow 10,000 highlights per user across books', async () => {
    const user = await newUser()
    for (let i = 0; i < MAX_HIGHLIGHTS_PER_USER / MAX_HIGHLIGHTS_PER_BOOK; i++) {
      await fill(user.id, { slug: `book-${i}`, userBookId: null }, MAX_HIGHLIGHTS_PER_BOOK - (i === 0 ? 1 : 0))
    }
    const results = await Promise.all([
      createHighlight(db(), user.id, PRIDE, row()),
      createHighlight(db(), user.id, PRIDE, row()),
    ])
    expect(results.filter((r) => r === 'limit-user')).toHaveLength(1)
    expect(results.filter((r) => typeof r === 'object')).toHaveLength(1)
  })

  it('still apply to a create with an id, though the same id again answers the row already there', async () => {
    const user = await newUser()
    const kept = await createHighlight(db(), user.id, PRIDE, { ...row(), id: '2d8b5e3a-4c6f-4a01-9c3d-5e7f9a1b3c4d' })
    expect(kept).toMatchObject({ created: true })
    await fill(user.id, PRIDE, 1)
    const limits = { perBook: 2, perUser: 10 }
    const fresh = { ...row(), id: '3e9c6f4b-5d7a-4b12-8d4e-6f8a0b2c4d5e' }
    expect(await createHighlight(db(), user.id, PRIDE, fresh, limits)).toBe('limit-book')
    const resent = { ...row(), id: '2d8b5e3a-4c6f-4a01-9c3d-5e7f9a1b3c4d' }
    expect(await createHighlight(db(), user.id, PRIDE, resent, limits)).toMatchObject({ created: false })
  })

  it('answer the per-book cap when a book and the reader are both full', async () => {
    const user = await newUser()
    await fill(user.id, PRIDE, 2)
    expect(await createHighlight(db(), user.id, PRIDE, row(), { perBook: 2, perUser: 2 })).toBe('limit-book')
  })
})

describe('the endpoints', () => {
  const origin = getConfig().appOrigin
  const pride = JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook
  const pages = bookPages(pride)
  const chapter6Page2 = pages.find((p) => p.chapterSlug === 'chapter-6' && p.page === 2)
  if (!chapter6Page2) throw new Error('fixture page missing')
  const passage = chapter6Page2.text.slice(100, 160)

  const signedIn = () => signedInReader(db())

  const post = (path: string, cookie: string | null, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${origin}${path}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  const createBody = (over: Record<string, unknown> = {}) => ({
    book: 'pride-and-prejudice',
    position: { chapter: 'chapter-6', page: 2 },
    start: 100,
    end: 160,
    text: passage,
    color: 'yellow',
    ...over,
  })

  const create = (cookie: string | null, over: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    handleCreate(post('/account/highlights/new', cookie, createBody(over), headers))

  const change = (cookie: string | null, id: string, body: unknown) =>
    handleChange(post(`/account/highlights/${id}`, cookie, body), id)

  const answer = async (response: Response) => [
    response.status,
    response.status === 403 ? null : (((await response.json()) as { error?: string }).error ?? null),
  ]
  const highlightOf = async (response: Response) => ((await response.json()) as { highlight: HighlightView }).highlight

  const exportAs = (cookie: string | null, slug: string, query = '') =>
    handleExport(
      new Request(`${origin}/account/highlights/export/${slug}${query}`, { headers: cookie ? { cookie } : {} }),
      slug,
    )

  it('creates, changes and deletes a highlight, computing its context on the server', async () => {
    const { user, cookie } = await signedIn()
    const response = await create(cookie, { note: '  Mine. ' })
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const highlight = await highlightOf(response)
    expect(highlight).toMatchObject({
      color: 'yellow',
      note: 'Mine.',
      text: passage,
      status: 'ok',
      place: { chapter: 'chapter-6', page: 2, label: 'Ch. 6 · p. 2', start: 100, end: 160 },
    })
    expect(highlight.place?.href).toBe(`/read/pride-and-prejudice/chapter-6/2#highlight-${highlight.id}`)
    expect(highlight).not.toHaveProperty('prefix')
    const [stored] = await raw<{ prefix: string; suffix: string }[]>`select prefix, suffix from highlights`
    expect(stored).toEqual({ prefix: chapter6Page2.text.slice(68, 100), suffix: chapter6Page2.text.slice(160, 192) })

    const recoloured = await change(cookie, highlight.id, { intent: 'update', color: 'pink', note: '' })
    expect(recoloured.status).toBe(200)
    expect(await highlightOf(recoloured)).toMatchObject({
      color: 'pink',
      note: null,
    })
    expect(await listForBook(db(), user.id, PRIDE)).toHaveLength(1)

    const deleted = await change(cookie, highlight.id, { intent: 'delete' })
    expect([deleted.status, await deleted.json()]).toEqual([200, { ok: true }])
    expect(await answer(await change(cookie, highlight.id, { intent: 'delete' }))).toEqual([404, 'not_found'])
  })

  it('creates a highlight with tags, normalised, and one without has none', async () => {
    const { user, cookie } = await signedIn()
    const tagged = await create(cookie, { tags: ['Stoicism', '#quotes', 'stoicism'] })
    expect(tagged.status).toBe(201)
    expect((await highlightOf(tagged)).tags).toEqual(['stoicism', 'quotes'])
    expect((await highlightOf(await create(cookie))).tags).toEqual([])
    expect((await listForBook(db(), user.id, PRIDE)).map((h) => h.tags)).toEqual([['stoicism', 'quotes'], []])
  })

  it('creates an underlined highlight, changes its style alone, and makes one without a style a fill', async () => {
    const { user, cookie } = await signedIn()
    const underlined = await highlightOf(await create(cookie, { style: 'underline', color: 'green', note: 'Kept.' }))
    expect(underlined).toMatchObject({ style: 'underline', color: 'green' })
    const struck = await change(cookie, underlined.id, { intent: 'update', style: 'strikethrough' })
    expect(struck.status).toBe(200)
    expect(await highlightOf(struck)).toMatchObject({ style: 'strikethrough', color: 'green', note: 'Kept.' })
    const recoloured = await highlightOf(await change(cookie, underlined.id, { intent: 'update', color: 'pink' }))
    expect(recoloured).toMatchObject({ style: 'strikethrough', color: 'pink' })
    expect((await getHighlight(db(), user.id, underlined.id))?.style).toBe('strikethrough')

    expect((await highlightOf(await create(cookie))).style).toBe('fill')
    expect((await listForBook(db(), user.id, PRIDE)).map((h) => h.style)).toEqual(['strikethrough', 'fill'])
  })

  it('answers 400 invalid for a style it doesn’t know, and keeps the one it had', async () => {
    const { user, cookie } = await signedIn()
    expect(await answer(await create(cookie, { style: 'wavy' }))).toEqual([400, 'invalid'])
    const highlight = await highlightOf(await create(cookie, { style: 'underline' }))
    expect(await answer(await change(cookie, highlight.id, { intent: 'update', style: 'wavy' }))).toEqual([
      400,
      'invalid',
    ])
    expect((await getHighlight(db(), user.id, highlight.id))?.style).toBe('underline')
  })

  it('changes a highlight’s tags, alone or with its colour, clears them with [], and moves its updatedAt', async () => {
    const { user, cookie } = await signedIn()
    const highlight = await highlightOf(await create(cookie, { note: 'Kept.' }))
    /** Views carry milliseconds, so a change in the create's millisecond would show the same time. */
    const [before] = await raw<{ at: Date }[]>`
      update highlights set updated_at = now() - interval '1 minute' where id = ${highlight.id} returning updated_at as at`
    const tagged = await change(cookie, highlight.id, { intent: 'update', tags: ['later', 'To-Research'] })
    expect(tagged.status).toBe(200)
    const view = await highlightOf(tagged)
    expect(view).toMatchObject({ tags: ['later', 'to-research'], color: 'yellow', note: 'Kept.' })
    expect(view.updatedAt > (before?.at.toISOString() ?? '')).toBe(true)
    expect(scheduleReadwisePush).toHaveBeenLastCalledWith(user.id)

    const both = await highlightOf(await change(cookie, highlight.id, { intent: 'update', color: 'pink', tags: ['x'] }))
    expect(both).toMatchObject({ tags: ['x'], color: 'pink', note: 'Kept.' })
    const note = await highlightOf(await change(cookie, highlight.id, { intent: 'update', note: 'New.' }))
    expect(note).toMatchObject({ tags: ['x'], note: 'New.' })
    const cleared = await highlightOf(await change(cookie, highlight.id, { intent: 'update', tags: [] }))
    expect(cleared.tags).toEqual([])
    expect((await getHighlight(db(), user.id, highlight.id))?.tags).toEqual([])
  })

  it('answers 400 invalid for bad tags, on a create or a change, and saves nothing', async () => {
    const { user, cookie } = await signedIn()
    const eleven = Array.from({ length: 11 }, (_, i) => `t${i}`)
    for (const tags of [['two words'], ['a'.repeat(33)], eleven, 'stoicism']) {
      expect(await answer(await create(cookie, { tags })), JSON.stringify(tags)).toEqual([400, 'invalid'])
    }
    expect(await listForBook(db(), user.id, PRIDE)).toHaveLength(0)
    const highlight = await highlightOf(await create(cookie, { tags: ['kept'] }))
    for (const tags of [['two words'], ['a'.repeat(33)], eleven, null]) {
      const answered = await answer(await change(cookie, highlight.id, { intent: 'update', color: 'pink', tags }))
      expect(answered, JSON.stringify(tags)).toEqual([400, 'invalid'])
    }
    expect(await getHighlight(db(), user.id, highlight.id)).toMatchObject({ tags: ['kept'], color: 'yellow' })
  })

  it('answers 201 for a highlight made with its own id, and 200 with that one when the create comes again', async () => {
    const { user, cookie } = await signedIn()
    const id = '4fad7a5c-6e8b-4c23-9e5f-7a9b1c3d5e6f'
    const first = await create(cookie, { id })
    expect(first.status).toBe(201)
    expect(await highlightOf(first)).toMatchObject({ id, text: passage })
    const again = await create(cookie, { id, color: 'pink' })
    expect(again.status).toBe(200)
    expect(await highlightOf(again)).toMatchObject({ id, color: 'yellow' })
    expect(await listForBook(db(), user.id, PRIDE)).toHaveLength(1)
  })

  it('answers 409 invalid for an id another reader holds, with nothing of their highlight', async () => {
    const owner = await signedIn()
    const other = await signedIn()
    const id = '5abe8b6d-7f9c-4d34-8f6a-8b0c2d4e6f7a'
    expect((await create(owner.cookie, { id, note: 'Private.' })).status).toBe(201)
    const response = await create(other.cookie, { id })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'invalid' })
    expect(await listForBook(db(), other.user.id, PRIDE)).toEqual([])
  })

  const open = (cookie: string | null, id: string) =>
    handleOpen(new Request(`${origin}/account/highlights/${id}`, { headers: cookie ? { cookie } : {} }), id)

  it('asks for a Readwise push after a highlight is made or changed, and not after a refusal or a delete', async () => {
    const { user, cookie } = await signedIn()
    vi.mocked(scheduleReadwisePush).mockClear()
    const highlight = await highlightOf(await create(cookie))
    expect(scheduleReadwisePush).toHaveBeenCalledExactlyOnceWith(user.id)
    vi.mocked(scheduleReadwisePush).mockClear()
    expect((await change(cookie, highlight.id, { intent: 'update', note: 'Again.' })).status).toBe(200)
    expect(scheduleReadwisePush).toHaveBeenCalledExactlyOnceWith(user.id)
    vi.mocked(scheduleReadwisePush).mockClear()
    await create(cookie, { text: 'not the passage' })
    await change(cookie, '6f1c0000-0000-4000-8000-000000000000', { intent: 'update', note: 'x' })
    await change(cookie, highlight.id, { intent: 'delete' })
    expect(scheduleReadwisePush).not.toHaveBeenCalled()
  })

  it('asks for webhooks to be sent after every change, deletions too, and not after a refusal', async () => {
    const { user, cookie } = await signedIn()
    /** How many times `work` asked. */
    const asked = async (work: () => Promise<Response>) => {
      vi.mocked(nudgeWebhooks).mockClear()
      await work()
      return vi.mocked(nudgeWebhooks).mock.calls.length
    }
    const { id } = await highlightOf(await create(cookie))
    expect(nudgeWebhooks).toHaveBeenCalled()
    expect(await asked(() => create(cookie, { text: 'not the passage' }))).toBe(0)
    expect(await asked(() => change(cookie, id, { intent: 'update', note: 'Again.' }))).toBe(1)
    expect(await asked(() => postForm(cookie, { intent: 'tags', id, tags: 'plot' }))).toBe(1)
    expect(await asked(() => change(cookie, id, { intent: 'delete' }))).toBe(1)
    expect(await asked(() => change(cookie, id, { intent: 'delete' }))).toBe(0)
    const second = await created(user.id, PRIDE)
    expect(await asked(() => postForm(cookie, { intent: 'delete', id: second.id }))).toBe(1)
    await created(user.id, PRIDE)
    expect(await asked(() => postForm(cookie, { intent: 'delete-book', book: 'pride-and-prejudice' }))).toBe(1)
    expect(await asked(() => postForm(cookie, { intent: 'delete-book', book: 'pride-and-prejudice' }))).toBe(0)
  })

  it('opens a highlight by its link: in the reader when signed in, through sign-in when not', async () => {
    const { cookie } = await signedIn()
    const highlight = await highlightOf(await create(cookie))
    const opened = await open(cookie, highlight.id)
    expect(opened.status).toBe(303)
    expect(opened.headers.get('location')).toBe(highlight.place?.href)
    expect(opened.headers.get('cache-control')).toBe('private, no-store')

    const signedOut = await open(null, highlight.id)
    expect(signedOut.status).toBe(302)
    expect(signedOut.headers.get('location')).toBe(
      `/login?next=${encodeURIComponent(`/account/highlights/${highlight.id}`)}`,
    )
  })

  it('answers 404 for someone else’s highlight, a deleted one, and an id that isn’t one', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const highlight = await highlightOf(await create(alice.cookie))
    expect((await open(bob.cookie, highlight.id)).status).toBe(404)
    await change(alice.cookie, highlight.id, { intent: 'delete' })
    expect((await open(alice.cookie, highlight.id)).status).toBe(404)
    expect((await open(alice.cookie, 'not-a-uuid')).status).toBe(404)
    expect((await open(null, 'not-a-uuid')).status).toBe(404)
  })

  it('sends a highlight it can no longer place to its book’s highlights', async () => {
    const { user, cookie } = await signedIn()
    const [gone] = await raw<{ id: string }[]>`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color)
      values (${user.id}, 'a-book-since-removed', 'chapter-1', 1, 0, 1, 'x', 'yellow') returning id`
    const opened = await open(cookie, gone?.id ?? '')
    expect([opened.status, opened.headers.get('location')]).toEqual([
      303,
      '/account/highlights?book=a-book-since-removed',
    ])
  })

  it('answers 500 when the database fails, saying nothing of why', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      const failed = await open(cookie, '6f1c0000-0000-4000-8000-000000000000')
      expect([failed.status, await failed.text()]).toEqual([500, 'Something went wrong. Try again in a few minutes.'])
      expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[highlight link\] /)
    } finally {
      errors.mockRestore()
    }
  })

  it('maps every refusal to its status and code', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await create(null))).toEqual([401, 'signed_out'])
    expect(await answer(await create(cookie, { book: 'no-such-book' }))).toEqual([404, 'not_found'])
    expect(await answer(await create(cookie, { prefix: 'trust me' }))).toEqual([400, 'invalid'])
    expect(await answer(await create(cookie, { position: { chapter: 'chapter-6', page: 99 } }))).toEqual([
      400,
      'invalid',
    ])
    expect(await answer(await create(cookie, { position: { printedPage: 2 } }))).toEqual([400, 'invalid'])
    expect(await answer(await create(cookie, { end: chapter6Page2.text.length + 1 }))).toEqual([400, 'invalid'])
    expect(await answer(await create(cookie, { text: `${passage.slice(1)}x` }))).toEqual([409, 'stale'])
    expect(await answer(await handleCreate(post('/account/highlights/new', cookie, 'not json')))).toEqual([
      400,
      'invalid',
    ])
    expect(await answer(await change(cookie, 'not-a-uuid', { intent: 'delete' }))).toEqual([404, 'not_found'])
    expect(await answer(await change(null, '6f1c0000-0000-4000-8000-000000000000', { intent: 'delete' }))).toEqual([
      401,
      'signed_out',
    ])
  })

  it('lets a plain member reach the per-user limit, answers the next with no plan, and lets them add one after deleting one', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color)
      select ${user.id}, 'book-' || (n % 10), 'chapter-1', 1, 0, 1, 'x', 'yellow'
      from generate_series(1, ${MAX_HIGHLIGHTS_PER_USER}) as n`
    const refused = await create(cookie)
    expect([refused.status, await refused.json()]).toEqual([
      409,
      { error: 'quota', scope: 'user', max: MAX_HIGHLIGHTS_PER_USER },
    ])
    await raw`delete from highlights where id = (select id from highlights where user_id = ${user.id} limit 1)`
    expect((await create(cookie)).status).toBe(201)
  })

  it('lets a plain member reach the per-book limit, and answers the next with no plan', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color)
      select ${user.id}, 'pride-and-prejudice', 'chapter-6', 1, 0, 1, 'x', 'yellow'
      from generate_series(1, ${MAX_HIGHLIGHTS_PER_BOOK})`
    const response = await create(cookie)
    expect([response.status, await response.json()]).toEqual([
      409,
      { error: 'quota', scope: 'book', max: MAX_HIGHLIGHTS_PER_BOOK },
    ])
  })

  it('reads the open book’s highlights: signed out, not found, ready, and unavailable when the database fails', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const read = (cookie: string | null, book: string) =>
      bookHighlightsState(new Request(`${origin}/`, { headers: cookie ? { cookie } : {} }), book)
    expect(await read(null, 'pride-and-prejudice')).toEqual({ state: 'signed_out' })
    expect(await read(alice.cookie, 'no-such-book')).toEqual({ state: 'not_found' })
    const mine = await privateBook(alice.user.id)
    expect(await read(bob.cookie, slugOf(mine))).toEqual({ state: 'not_found' })
    expect(await read(alice.cookie, 'pride-and-prejudice')).toEqual({ state: 'ready', highlights: [] })
    const highlight = await highlightOf(await create(alice.cookie))
    expect(await read(alice.cookie, 'pride-and-prejudice')).toEqual({ state: 'ready', highlights: [highlight] })

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(await read(alice.cookie, 'pride-and-prejudice')).toEqual({ state: 'unavailable' })
      expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[book highlights\] /)
    } finally {
      errors.mockRestore()
    }
  })

  it('answers 404 to another user, for highlights and private books alike, from every route', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const highlight = await highlightOf(await create(alice.cookie))
    expect(await answer(await change(bob.cookie, highlight.id, { intent: 'update', note: 'Bob' }))).toEqual([
      404,
      'not_found',
    ])
    expect(await answer(await change(bob.cookie, highlight.id, { intent: 'delete' }))).toEqual([404, 'not_found'])

    const book = await privateBook(alice.user.id)
    const slug = slugOf(book)
    const privateBody = { book: slug, position: { chapter: 'only', page: 1 }, start: 0, end: 3, text: 'one' }
    expect((await create(alice.cookie, privateBody)).status).toBe(201)
    expect(await answer(await create(bob.cookie, privateBody))).toEqual([404, 'not_found'])
    expect((await exportAs(bob.cookie, slug)).status).toBe(404)
    const own = await exportAs(alice.cookie, slug)
    expect(own.status).toBe(200)
    expect(own.headers.get('content-disposition')).toBe('attachment; filename="notes-highlights.md"')
  })

  const highlightsPage = (cookie: string | null, book?: string, filter: HighlightFilter = {}) =>
    highlightsPageState(
      new Request(`${origin}/account/highlights${book ? `?book=${book}` : ''}`, { headers: cookie ? { cookie } : {} }),
      book,
      filter,
    )

  it('says on the list of books whether the reader has a Readwise token saved', async () => {
    const { user, cookie } = await signedIn()
    expect(await highlightsPage(cookie)).toMatchObject({ kind: 'all', readwise: false })
    await raw`
      insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4)
      values (${user.id}, 'readwise', ${Buffer.alloc(1)}, ${Buffer.alloc(12)}, ${Buffer.alloc(16)}, 1, 'abcd')`
    expect(await highlightsPage(cookie)).toMatchObject({ kind: 'all', readwise: true })
  })

  it('asks to catch up with Readwise when the Highlights page loads for a signed-in reader', async () => {
    const { user, cookie } = await signedIn()
    vi.mocked(catchUpReadwise).mockClear()
    await highlightsPage(null)
    expect(catchUpReadwise).not.toHaveBeenCalled()
    await highlightsPage(cookie)
    await highlightsPage(cookie, 'pride-and-prejudice')
    expect(vi.mocked(catchUpReadwise).mock.calls).toEqual([[user.id], [user.id]])
  })

  it('narrows one book’s highlights by words, colour and note, and still counts them all', async () => {
    const { user, cookie } = await signedIn()
    await created(user.id, PRIDE, {
      exact: 'A truth universally acknowledged',
      color: 'yellow',
      note: 'The café scene',
    })
    await created(user.id, PRIDE, { exact: 'A single man in possession', color: 'green' })
    await created(user.id, PRIDE, { exact: 'Of a good fortune', color: 'green', note: 'Money' })
    await created(user.id, CODE_BOOK, { exact: 'A truth in another book', color: 'yellow' })
    const shown = async (filter: HighlightFilter) => {
      const state = await highlightsPage(cookie, 'pride-and-prejudice', filter)
      if (state.kind !== 'book') throw new Error(state.kind)
      return [state.highlights.map((h) => h.text).sort(), state.total]
    }

    expect(await shown({})).toEqual([
      ['A single man in possession', 'A truth universally acknowledged', 'Of a good fortune'],
      3,
    ])
    expect(await shown({ q: 'TRUTH' })).toEqual([['A truth universally acknowledged'], 3])
    expect(await shown({ q: 'cafe' })).toEqual([['A truth universally acknowledged'], 3])
    expect(await shown({ color: 'green' })).toEqual([['A single man in possession', 'Of a good fortune'], 3])
    expect(await shown({ noted: true })).toEqual([['A truth universally acknowledged', 'Of a good fortune'], 3])
    expect(await shown({ color: 'green', noted: true })).toEqual([['Of a good fortune'], 3])
    expect(await shown({ q: 'nothing like this' })).toEqual([[], 3])
  })

  it('narrows one book’s highlights to a tag, and counts the tags in that book alone', async () => {
    const { user, cookie } = await signedIn()
    await created(user.id, PRIDE, { exact: 'A truth', tags: ['stoicism', 'quotes'] })
    await created(user.id, PRIDE, { exact: 'A single man', tags: ['quotes'], color: 'green' })
    await created(user.id, PRIDE, { exact: 'Of a good fortune' })
    await created(user.id, CODE_BOOK, { exact: 'Code', tags: ['stoicism', 'elsewhere'] })
    const state = async (filter: HighlightFilter) => {
      const found = await highlightsPage(cookie, 'pride-and-prejudice', filter)
      if (found.kind !== 'book') throw new Error(found.kind)
      return found
    }
    const all = await state({})
    expect(all.tags).toEqual([
      { tag: 'quotes', count: 2 },
      { tag: 'stoicism', count: 1 },
    ])
    expect(all.tagsInUse).toEqual(['quotes', 'stoicism', 'elsewhere'])
    const stoic = await state({ tag: 'stoicism' })
    expect([stoic.highlights.map((h) => h.text), stoic.total]).toEqual([['A truth'], 3])
    expect(stoic.tags).toEqual(all.tags)
    expect((await state({ tag: 'quotes', color: 'green' })).highlights.map((h) => h.text)).toEqual(['A single man'])
    expect((await state({ q: 'stoicism' })).highlights.map((h) => h.text)).toEqual(['A truth'])
  })

  it('narrows every book to a tag from the main page, offering the tags in use there too', async () => {
    const { user, cookie } = await signedIn()
    const code = await created(user.id, CODE_BOOK, { exact: 'Code', tags: ['stoicism'], color: 'green' })
    await created(user.id, PRIDE, { exact: 'A truth', tags: ['stoicism', 'quotes'] })
    await created(user.id, PRIDE, { exact: 'Not tagged' })
    await raw`update highlights set updated_at = now() + interval '1 minute' where id = ${code.id}`
    const found = await highlightsPage(cookie, undefined, { tag: 'stoicism' })
    if (found.kind !== 'search') throw new Error(found.kind)
    expect(found.hits.map((h) => [h.text, h.tags])).toEqual([
      ['Code', ['stoicism']],
      ['A truth', ['stoicism', 'quotes']],
    ])
    expect(found.tags).toEqual([
      { tag: 'stoicism', count: 2 },
      { tag: 'quotes', count: 1 },
    ])
    const green = await highlightsPage(cookie, undefined, { tag: 'stoicism', color: 'green' })
    expect(green.kind === 'search' && green.hits.map((h) => h.text)).toEqual(['Code'])
    const typed = await highlightsPage(cookie, undefined, { q: 'quotes' })
    expect(typed.kind === 'search' && typed.hits.map((h) => h.text)).toEqual(['A truth'])
    const books = await highlightsPage(cookie)
    expect(books.kind === 'all' && books.tags).toEqual(found.tags)
  })

  it('searches every book from the main page: the reader’s own, newest changed first, naming each book', async () => {
    const { user, cookie } = await signedIn()
    const bob = await signedIn()
    const book = await privateBook(user.id)
    const gone = await privateBook(user.id)
    const hidden = await privateBook(user.id)
    const pride = await created(user.id, PRIDE, { exact: 'A truth universally acknowledged', color: 'yellow' })
    const code = await created(user.id, CODE_BOOK, {
      exact: 'Some code',
      color: 'green',
      style: 'underline',
      note: 'The truth of it',
    })
    await created(user.id, book, { exact: 'Truth in my own notes', color: 'green' })
    const removed = await created(user.id, refFor('gone-book'), { exact: 'A truth from a removed book', color: 'pink' })
    await created(user.id, gone, { exact: 'A truth in a deleted book' })
    await created(user.id, hidden, { exact: 'A truth in a book being uploaded again' })
    await created(user.id, PRIDE, { exact: 'Nothing to find here' })
    await created(bob.user.id, PRIDE, { exact: 'Bob’s truth', note: 'truth' })
    await raw`update highlights set updated_at = now() + interval '2 minutes' where id = ${code.id}`
    await raw`update highlights set updated_at = now() + interval '1 minute' where id = ${pride.id}`
    await raw`update highlights set updated_at = now() - interval '1 minute' where id = ${removed.id}`
    expect(await deleteBook(db(), user.id, gone.userBookId as string)).toBe(true)
    await raw`update user_books set status = 'uploading' where id = ${hidden.userBookId}`

    const found = await highlightsPage(cookie, undefined, { q: 'truth' })
    if (found.kind !== 'search') throw new Error(found.kind)
    expect(found.filter).toEqual({ q: 'truth' })
    expect(found.more).toBe(false)
    expect(found.hits.map((h) => [h.text, h.note, h.color, h.book])).toEqual([
      [
        'Some code',
        'The truth of it',
        'green',
        { slug: 'fixture-code-book', title: expect.any(String), author: expect.any(String), removed: false },
      ],
      [
        'A truth universally acknowledged',
        null,
        'yellow',
        { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen', removed: false },
      ],
      ['Truth in my own notes', null, 'green', { slug: slugOf(book), title: 'Notes', author: 'Ada', removed: false }],
      [
        'A truth from a removed book',
        null,
        'pink',
        { slug: 'gone-book', title: 'A book no longer in the library', author: '', removed: true },
      ],
    ])
    expect(found.hits.map((h) => h.style)).toEqual(['underline', 'fill', 'fill', 'fill'])
    expect(found.hits[0]).toMatchObject({ id: code.id, updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) })

    const green = await highlightsPage(cookie, undefined, { color: 'green', noted: true })
    expect(green.kind === 'search' && green.hits.map((h) => h.text)).toEqual(['Some code'])
    expect(await highlightsPage(bob.cookie, undefined, { q: 'acknowledged' })).toEqual({
      kind: 'search',
      filter: { q: 'acknowledged' },
      hits: [],
      more: false,
      tags: [],
    })
    expect((await highlightsPage(cookie)).kind).toBe('all')
  })

  it('keeps the 100 most recently changed matches across books, and says there were more', async () => {
    const { user, cookie } = await signedIn()
    const fill = (book: BookRef, n: number, exact: string) => raw`
      insert into highlights (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, color,
        updated_at)
      select ${user.id}, ${book.slug}, ${book.userBookId}, 'chapter-6', 1, 0, 1, ${exact}, 'yellow',
        now() - make_interval(secs => i)
      from generate_series(1, ${n}) as i`
    await fill(PRIDE, 60, 'match')
    await fill(CODE_BOOK, 40, 'match')
    await fill(CODE_BOOK, 5, 'other')
    const exactly = await highlightsPage(cookie, undefined, { q: 'match' })
    expect(exactly.kind === 'search' && [exactly.hits.length, exactly.more]).toEqual([100, false])

    const newest = await created(user.id, PRIDE, { exact: 'match' })
    const over = await highlightsPage(cookie, undefined, { q: 'match' })
    if (over.kind !== 'search') throw new Error(over.kind)
    expect([over.hits.length, over.more, over.hits[0]?.id]).toEqual([100, true, newest.id])
    const times = over.hits.map((h) => h.updatedAt)
    expect(times).toEqual([...times].sort().reverse())
  })

  it('answers /account/highlights?book= with the owner’s private book only; anyone else gets a 404', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    const book = await privateBook(alice.user.id)
    const slug = slugOf(book)
    const privateBody = { book: slug, position: { chapter: 'only', page: 1 }, start: 0, end: 3, text: 'one' }
    expect((await create(alice.cookie, privateBody)).status).toBe(201)

    const own = await highlightsPage(alice.cookie, slug)
    expect(own.kind === 'book' && [own.book, own.highlights.map((h) => h.text)]).toEqual([
      { slug, title: 'Notes', author: 'Ada', removed: false },
      ['one'],
    ])
    expect(await highlightsPage(bob.cookie, slug)).toEqual({ kind: 'not_found' })
    expect(await highlightsPage(bob.cookie, 'no-such-book')).toEqual({ kind: 'not_found' })
    expect(await highlightsPage(null, slug)).toEqual({ kind: 'signed_out' })

    expect((await create(alice.cookie)).status).toBe(201)
    const list = await highlightsPage(alice.cookie)
    expect(list.kind === 'all' && list.books.map((b) => [b.slug, b.title, b.removed, b.highlights])).toEqual([
      ['pride-and-prejudice', 'Pride and Prejudice', false, 1],
      [slug, 'Notes', false, 1],
    ])
    expect(await highlightsPage(bob.cookie)).toEqual({ kind: 'all', books: [], readwise: false, tags: [] })
  })

  it('exports Markdown as an attachment for a plain member, and sends a signed-out visitor to sign in', async () => {
    const { cookie } = await signedIn()
    await create(cookie, { note: 'A note.' })
    const response = await exportAs(cookie, 'pride-and-prejudice')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="pride-and-prejudice-highlights.md"')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const markdown = await response.text()
    const today = new Date().toISOString().slice(0, 10)
    /** The export day, the origin and the highlight's id change from run to run, so they're named in the snapshot. */
    const stable = markdown
      .replaceAll(today, '<today>')
      .replaceAll(origin, '<origin>')
      .replace(/#highlight-[0-9a-f-]+/g, '#highlight-<id>')
    expect(stable).toMatchInlineSnapshot(`
      "---
      title: "Pride and Prejudice"
      author: "Jane Austen"
      source: "<origin>/account/highlights?book=pride-and-prejudice"
      exported: <today>
      highlights: 1
      notes: 1
      tags:
        - "folio"
        - "highlights"
      ---

      # Pride and Prejudice

      Jane Austen · 1 highlight · exported from Folio on <today>

      ## 6. Chapter 6

      > ad a good appetite; but you must remember that four evenings

      A note.

      [Ch. 6 · p. 2](<origin>/read/pride-and-prejudice/chapter-6/2#highlight-<id>)
      "
    `)

    const out = await exportAs(null, 'pride-and-prejudice')
    expect(out.status).toBe(302)
    expect(out.headers.get('location')).toBe(
      `/login?next=${encodeURIComponent('/account/highlights?book=pride-and-prejudice')}`,
    )
    expect((await exportAs(cookie, 'no-such-book')).status).toBe(404)
    expect((await exportAs(cookie, '..%2Fetc')).status).toBe(404)
  })

  const exportAll = (cookie: string | null, query = '') =>
    handleExportAll(new Request(`${origin}/account/highlights/export${query}`, { headers: cookie ? { cookie } : {} }))

  it('cites a private book with its publisher and year when ?cite= asks, and an article by its address', async () => {
    const { user, cookie } = await signedIn()
    const book = await privateBook(user.id)
    await raw`update user_books set publisher = 'Penguin', published_year = 1999 where id = ${book.userBookId}`
    await created(user.id, book, { chapter: 'only', page: 1, start: 0, end: 3, exact: 'one' })
    const slug = slugOf(book)

    const markdown = await (await exportAs(cookie, slug, '?cite=mla')).text()
    expect(markdown).toContain('\ncite: "mla"\n')
    expect(markdown).toContain('\n\nCite: Ada. *Notes*. Penguin, 1999, ch. 1.\n')

    const article = await privateBook(user.id)
    await raw`update user_books set title = 'On Reading', article_url = 'https://example.com/on-reading'
      where id = ${article.userBookId}`
    await created(user.id, article, { chapter: 'only', page: 1, start: 0, end: 3, exact: 'one' })
    await create(cookie)
    const all = await (await exportAll(cookie, '?cite=chicago')).text()
    expect(all.match(/^Cite: .*$/gm)).toEqual([
      'Cite: Ada, *Notes* (Penguin, 1999), chap. 1.',
      'Cite: Ada, "On Reading," <https://example.com/on-reading>.',
      'Cite: Jane Austen, *Pride and Prejudice*, chap. 6.',
    ])
  })

  it('exports one book, or all of them, as CSV with a byte order mark, named for the format', async () => {
    const { cookie } = await signedIn()
    await create(cookie, { note: '=SUM(A1)' })
    const today = new Date().toISOString().slice(0, 10)

    const one = await exportAs(cookie, 'pride-and-prejudice', '?format=csv&cite=mla')
    expect(one.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(one.headers.get('content-disposition')).toBe('attachment; filename="pride-and-prejudice-highlights.csv"')
    expect(one.headers.get('cache-control')).toBe('private, no-store')
    /** `text()` drops a byte order mark, as UTF-8 decoding does, so the bytes show it. */
    expect([...new Uint8Array(await one.clone().arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const csv = await one.text()
    const [header, row, end] = csv.split('\r\n')
    expect(header).toBe(
      '"book_title","author","chapter","location","text","note","tags","color","style","created_at","updated_at","url","book","citation"',
    )
    expect(row).toMatch(/^"Pride and Prejudice","Jane Austen","Chapter 6","Ch\. 6 · p\. 2",/)
    expect(row).toContain(`,"'=SUM(A1)",`)
    expect(row).toMatch(/,"pride-and-prejudice","Austen, Jane\. Pride and Prejudice\. ch\. 6\."$/)
    expect(end).toBe('')

    const all = await exportAll(cookie, '?format=csv')
    expect(all.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(all.headers.get('content-disposition')).toBe(`attachment; filename="folio-highlights-${today}.csv"`)
    expect((await all.text()).split('\r\n')).toHaveLength(3)
  })

  it('exports JSON with the same highlight fields as GET /api/v1/highlights, named for the format', async () => {
    const { user, cookie } = await signedIn()
    await create(cookie, { note: 'A note.', tags: ['quotes'] })
    const today = new Date().toISOString().slice(0, 10)

    const one = await exportAs(cookie, 'pride-and-prejudice', '?format=json')
    expect(one.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(one.headers.get('content-disposition')).toBe('attachment; filename="pride-and-prejudice-highlights.json"')
    const file: unknown = await one.json()
    const api = await highlightsData(db(), user.id, { book: null, updatedAfter: null, cursor: null, limit: 100 })
    const [item] = api.items
    if (!item) throw new Error('the API answered no highlight')
    const { book: _book, bookTitle: _bookTitle, ...fields } = item
    expect(file).toEqual({
      format: 'folio-highlights',
      version: 1,
      exportedAt: expect.stringMatching(new RegExp(`^${today}T`)),
      citationStyle: null,
      books: [
        {
          book: 'pride-and-prejudice',
          title: 'Pride and Prejudice',
          author: 'Jane Austen',
          removed: false,
          highlights: [{ ...fields, citation: null }],
        },
      ],
    })

    const all = await exportAll(cookie, '?format=json&cite=apa')
    expect(all.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(all.headers.get('content-disposition')).toBe(`attachment; filename="folio-highlights-${today}.json"`)
    expect(await all.json()).toMatchObject({
      citationStyle: 'apa',
      books: [{ highlights: [{ citation: 'Austen, J. (n.d.). Pride and Prejudice. Chapter 6.' }] }],
    })
  })

  it('answers today’s Markdown for an unknown cite or format, as for none, looking up no book details', async () => {
    const { cookie } = await signedIn()
    await create(cookie, { note: 'A note.' })
    vi.mocked(exportSources).mockClear()
    const plain = await (await exportAs(cookie, 'pride-and-prejudice')).text()
    const unknown = await exportAs(cookie, 'pride-and-prejudice', '?cite=harvard&format=pdf')
    expect(unknown.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(await unknown.text()).toBe(plain)
    expect(plain).not.toContain('Cite:')
    expect(await (await exportAll(cookie, '?cite=')).text()).toBe(await (await exportAll(cookie)).text())
    expect(await (await exportAll(cookie, '?format=csv')).text()).not.toContain('citation')
    expect(exportSources).not.toHaveBeenCalled()
    await exportAs(cookie, 'pride-and-prejudice', '?cite=apa')
    expect(exportSources).toHaveBeenCalledOnce()
  })

  it('exports every book in one file, in title order, removed books last, and only the reader’s own', async () => {
    const { user, cookie } = await signedIn()
    await create(cookie, { note: 'Mine.' })
    await created(user.id, CODE_BOOK, { exact: 'Code that moved away.' })
    const book = await privateBook(user.id)
    await created(user.id, book, { chapter: 'only', page: 1, start: 0, end: 3, exact: 'one' })
    await created(user.id, refFor('gone-book'), { exact: 'From a book that left.' })
    const other = await signedIn()
    await created(other.user.id, PRIDE, { exact: 'Not yours.' })
    const theirs = await privateBook(other.user.id)
    await raw`update user_books set title = 'Their Secret Book' where id = ${theirs.userBookId}`
    await created(other.user.id, theirs, { exact: 'Also not yours.' })

    const response = await exportAll(cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="folio-highlights-${new Date().toISOString().slice(0, 10)}.md"`,
    )
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const markdown = await response.text()
    expect(markdown).toMatch(/^---\ntitle: "Folio highlights"\n/)
    expect(markdown).toContain('\nbooks: 4\nhighlights: 4\nnotes: 1\n')
    expect(markdown.match(/^## .*$/gm)).toEqual([
      '## A Small Book of Code',
      '## Notes',
      '## Pride and Prejudice',
      '## A book no longer in the library',
    ])
    expect(markdown).toContain('`gone-book` · 1 highlight · 0 notes')
    expect(markdown).toContain(`[Open in Folio](${origin}/account/highlights?book=pride-and-prejudice)`)
    expect(markdown).toContain('### 6. Chapter 6')
    expect(markdown).not.toContain('Not yours.')
    expect(markdown).not.toContain('Their Secret Book')
    expect(markdown).not.toContain('Also not yours.')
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
      expect((await exportAs(cookie, 'pride-and-prejudice')).status).toBe(500)
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[highlights export all\] /),
        expect.stringMatching(/^\[highlights export\] /),
      ])
    } finally {
      errors.mockRestore()
    }
  })

  it('exports "No highlights yet." for a reader with none, and sends a signed-out visitor to sign in', async () => {
    const { cookie } = await signedIn()
    const markdown = await (await exportAll(cookie)).text()
    expect(markdown).toContain('\nbooks: 0\n')
    expect(markdown.match(/No highlights yet\./g)).toHaveLength(1)

    const out = await exportAll(null)
    expect(out.status).toBe(302)
    expect(out.headers.get('location')).toBe(`/login?next=${encodeURIComponent('/account/highlights')}`)
  })

  it('finds a highlight again after its page text moved, and lists one it cannot find as missing', async () => {
    const { user, cookie } = await signedIn()
    await create(cookie)
    await raw`update highlights set start_offset = 0, end_offset = 60, page = 1`
    await createHighlight(db(), user.id, PRIDE, row({ exact: 'Text that is in no book at all.', start: 0, end: 31 }))
    const markdown = await (await exportAs(cookie, 'pride-and-prejudice')).text()
    expect(markdown).toContain('/read/pride-and-prejudice/chapter-6/2#highlight-')
    expect(markdown).toContain('## Passages no longer found\n\n> Text that is in no book at all.')
  })

  const postForm = (cookie: string, fields: Record<string, string>) =>
    handleHighlightsForm(
      new Request(`${origin}/account/highlights`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
      }),
    )

  it('deletes one highlight, or a whole book of them, from the account page form', async () => {
    const { user, cookie } = await signedIn()
    const highlight = await highlightOf(await create(cookie))
    await create(cookie)
    const form = (fields: Record<string, string>, who = cookie) => postForm(who, fields)
    const other = await signedIn()
    expect((await form({ intent: 'delete', id: highlight.id }, other.cookie)).headers.get('location')).toBe(
      '/account/highlights?error=missing',
    )
    expect((await form({ intent: 'delete', id: highlight.id })).headers.get('location')).toBe(
      '/account/highlights?book=pride-and-prejudice&status=deleted',
    )
    expect(await listForBook(db(), user.id, PRIDE)).toHaveLength(1)
    const [kept] = await listForBook(db(), user.id, PRIDE)
    const second = await created(user.id, PRIDE)
    expect(
      (await form({ intent: 'delete', id: second.id, q: '  café au lait ', color: 'pink', noted: '1' })).headers.get(
        'location',
      ),
    ).toBe('/account/highlights?book=pride-and-prejudice&status=deleted&q=caf%C3%A9+au+lait&color=pink&noted=1')
    const third = await created(user.id, PRIDE)
    expect(
      (await form({ intent: 'delete', id: third.id, q: '', color: 'purple', noted: 'no' })).headers.get('location'),
    ).toBe('/account/highlights?book=pride-and-prejudice&status=deleted')
    expect((await listForBook(db(), user.id, PRIDE)).map((h) => h.id)).toEqual([kept?.id])
    expect((await form({ intent: 'delete-book', book: 'pride-and-prejudice' })).headers.get('location')).toBe(
      '/account/highlights?status=deleted-book',
    )
    expect(await listForBook(db(), user.id, PRIDE)).toHaveLength(0)
    expect((await form({ intent: 'nope' })).headers.get('location')).toBe('/account/highlights?error=invalid')
  })

  it('keeps the tag filter when a highlight is deleted from the account page', async () => {
    const { user, cookie } = await signedIn()
    const highlight = await created(user.id, PRIDE, { tags: ['quotes'] })
    const location = (await postForm(cookie, { intent: 'delete', id: highlight.id, tag: 'Quotes' })).headers.get(
      'location',
    )
    expect(location).toBe('/account/highlights?book=pride-and-prejudice&status=deleted&tag=quotes')
  })

  it('saves the tags typed on the account page, keeping the filter, and asks for a Readwise push', async () => {
    const { user, cookie } = await signedIn()
    const highlight = await created(user.id, PRIDE, { tags: ['old'] })
    vi.mocked(scheduleReadwisePush).mockClear()
    const response = await postForm(cookie, {
      intent: 'tags',
      id: highlight.id,
      tags: ' Stoicism, quotes  #later ',
      q: 'truth',
      color: 'pink',
      noted: '1',
      tag: 'old',
    })
    expect(response.headers.get('location')).toBe(
      '/account/highlights?book=pride-and-prejudice&status=tagged&q=truth&color=pink&noted=1&tag=old',
    )
    expect((await getHighlight(db(), user.id, highlight.id))?.tags).toEqual(['stoicism', 'quotes', 'later'])
    expect(scheduleReadwisePush).toHaveBeenCalledWith(user.id)

    const cleared = await postForm(cookie, { intent: 'tags', id: highlight.id, tags: '' })
    expect(cleared.headers.get('location')).toBe('/account/highlights?book=pride-and-prejudice&status=tagged')
    expect((await getHighlight(db(), user.id, highlight.id))?.tags).toEqual([])
  })

  it('refuses tags that don’t parse, saving nothing, and a highlight that isn’t the reader’s', async () => {
    const { user, cookie } = await signedIn()
    const highlight = await created(user.id, PRIDE, { tags: ['kept'] })
    const eleven = Array.from({ length: 11 }, (_, i) => `t${i}`).join(' ')
    for (const tags of ['what?', 'a'.repeat(33), eleven]) {
      const response = await postForm(cookie, { intent: 'tags', id: highlight.id, tags, color: 'pink' })
      expect(response.headers.get('location'), tags).toBe(
        '/account/highlights?book=pride-and-prejudice&error=tags&color=pink',
      )
    }
    expect((await getHighlight(db(), user.id, highlight.id))?.tags).toEqual(['kept'])
    const other = await signedIn()
    expect(
      (await postForm(other.cookie, { intent: 'tags', id: highlight.id, tags: 'x' })).headers.get('location'),
    ).toBe('/account/highlights?error=missing')
    expect((await postForm(cookie, { intent: 'tags', id: 'nope', tags: 'x' })).headers.get('location')).toBe(
      '/account/highlights?error=invalid',
    )
    expect((await getHighlight(db(), user.id, highlight.id))?.tags).toEqual(['kept'])
  })
})
