import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultParseSearch } from '@tanstack/react-router'
import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { bookDir, makeBookDir } from '~/server/audiobooks/files'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleLibraryBulk } from '~/server/library/bulk'
import { BOOK_DOWNLOAD_LIMIT } from '~/server/rate-limit'
import { getStatus } from '~/server/reading-status/store'
import { listRemoved } from '~/server/removed-books/store'
import { createShelf, listShelves } from '~/server/shelves/store'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readEpub } from '~/shared/import/epub'
import { readZip } from '~/shared/import/zip'
import { MAX_SHELF_BOOKS_PER_USER, shelfNameKey } from '~/shared/shelves/shelves'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { signedInReader } from '../../../support/server/users'

const db = () => getDb()
const config = getConfig() as { appOrigin: string; audiobooksDir: string | null }
const audiobooks = mkdtempSync(join(tmpdir(), 'bulk-audiobooks-'))

beforeEach(() => {
  config.audiobooksDir = audiobooks
})
afterAll(async () => {
  rmSync(audiobooks, { recursive: true, force: true })
  await closeDb()
})

const PRIDE = 'pride-and-prejudice'
const CODE_BOOK = 'fixture-code-book'
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

/** Posts the library's form as the browser does, with `book` once for each ticked book. */
function post(cookie: string | null, books: readonly string[], fields: Record<string, string>): Promise<Response> {
  const body = new URLSearchParams(books.map((book) => ['book', book]))
  for (const [name, value] of Object.entries(fields)) body.append(name, value)
  return handleLibraryBulk(
    new Request(`${config.appOrigin}/account/library/bulk`, {
      method: 'POST',
      headers: {
        origin: config.appOrigin,
        'content-type': 'application/x-www-form-urlencoded',
        ...(cookie ? { cookie } : {}),
      },
      body,
    }),
  )
}

/** Where a 303 sends the reader: the library's search, as the router reads it. */
function backAt(response: Response): Record<string, unknown> {
  expect(response.status).toBe(303)
  const { pathname, search } = new URL(response.headers.get('location') ?? '', config.appOrigin)
  expect(pathname).toBe('/library')
  return defaultParseSearch(search)
}

async function shelf(userId: number, name: string, rules: SmartRules | null = null): Promise<string> {
  const made = await createShelf(db(), userId, { name, key: shelfNameKey(name) }, null, rules)
  if (typeof made === 'string') throw new Error(made)
  return made.id
}

const deletions = (userId: number) => raw<{ book: string }[]>`
  select detail->>'bookId' as book from audit_events where user_id = ${userId} and event = 'book.deleted' order by id`

describe('the form', () => {
  it('sends a signed-out visitor to sign in, back to the library', async () => {
    const response = await post(null, [PRIDE], { intent: 'remove' })
    expect([response.status, response.headers.get('location')]).toEqual([303, '/login?next=%2Flibrary'])
  })

  it('refuses a form from another site', async () => {
    const { user, cookie } = await signedInReader(db())
    const response = await handleLibraryBulk(
      new Request(`${config.appOrigin}/account/library/bulk`, {
        method: 'POST',
        headers: { origin: 'https://evil.example', cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ book: PRIDE, intent: 'remove' }),
      }),
    )
    expect(response.status).toBe(403)
    expect(await listRemoved(db(), user.id)).toEqual([])
  })

  it('goes back to the same search in select mode when the form is wrong', async () => {
    const { cookie } = await signedInReader(db())
    expect(backAt(await post(cookie, [], { intent: 'remove', back: '?q=%221984%22&sort=title' }))).toEqual({
      q: '1984',
      sort: 'title',
      select: 1,
      error: 'invalid',
    })
  })
})

describe('adding to a shelf', () => {
  it('adds the books, and says how many were added and skipped, and to which shelf', async () => {
    const { user, cookie } = await signedInReader(db())
    const { user: bob } = await signedInReader(db())
    const mine = privateBookSlug(await readyEbook(raw, user.id))
    const his = privateBookSlug(await readyEbook(raw, bob.id))
    const poetry = await shelf(user.id, 'Poetry')
    const response = await post(cookie, [PRIDE, mine, his, 'not-in-the-catalogue'], {
      intent: 'shelve',
      shelf: poetry,
      back: '?q=%221984%22&filter=classics',
    })
    expect(backAt(response)).toEqual({
      q: '1984',
      filter: 'classics',
      select: 1,
      done: 'shelve',
      count: 2,
      skipped: 2,
      shelf: poetry,
    })
    const [row] = await listShelves(db(), user.id)
    expect(row?.books).toHaveLength(2)
    expect(row?.books).toEqual(expect.arrayContaining([refFor(PRIDE), refFor(mine)]))
  })

  it('answers missing, invalid for a smart shelf, and limit when the shelves are full', async () => {
    const { user, cookie } = await signedInReader(db())
    const smart = await shelf(user.id, 'Done', { statuses: ['finished'] })
    const full = await shelf(user.id, 'Full')
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug)
      select ${full}, ${user.id}, 'book-' || g from generate_series(1, ${MAX_SHELF_BOOKS_PER_USER}) g`
    const answer = async (id: string) => backAt(await post(cookie, [PRIDE], { intent: 'shelve', shelf: id }))
    expect(await answer(NOWHERE)).toEqual({ select: 1, error: 'missing' })
    expect(await answer(smart)).toEqual({ select: 1, error: 'invalid' })
    expect(await answer(full)).toEqual({ select: 1, error: 'limit' })
  })
})

describe('setting a status', () => {
  it('sets it for each book, logging a read for each one finished', async () => {
    const { user, cookie } = await signedInReader(db())
    const { user: bob } = await signedInReader(db())
    const mine = privateBookSlug(await readyEbook(raw, user.id))
    const heard = privateBookSlug(await readyAudiobook(raw, user.id))
    const his = privateBookSlug(await readyEbook(raw, bob.id))
    const response = await post(cookie, [PRIDE, mine, heard, his, 'not-in-the-catalogue'], {
      intent: 'status',
      status: 'finished',
    })
    expect(backAt(response)).toEqual({ select: 1, done: 'status', count: 3, skipped: 2, set: 'finished' })
    for (const slug of [PRIDE, mine, heard])
      expect(await getStatus(db(), user.id, refFor(slug))).toMatchObject({ stored: { status: 'finished' }, reads: 1 })
    expect(await raw`select 1 from book_status where user_book_id = ${refFor(his).userBookId}`).toHaveLength(0)
  })

  it('takes the status off with none', async () => {
    const { user, cookie } = await signedInReader(db())
    await post(cookie, [PRIDE, CODE_BOOK], { intent: 'status', status: 'finished' })
    const response = await post(cookie, [PRIDE, CODE_BOOK], { intent: 'status', status: 'none' })
    expect(backAt(response)).toEqual({ select: 1, done: 'status', count: 2, skipped: 0, set: 'none' })
    expect(await getStatus(db(), user.id, refFor(PRIDE))).toEqual({ stored: null, reads: 0, finishedAt: null })
  })
})

describe('removing', () => {
  it('hides catalogue books, and keeps the reader’s own unless they ask to delete them', async () => {
    const { user, cookie } = await signedInReader(db())
    const mine = await readyEbook(raw, user.id)
    const response = await post(cookie, [PRIDE, CODE_BOOK, privateBookSlug(mine), 'not-in-the-catalogue'], {
      intent: 'remove',
    })
    expect(backAt(response)).toEqual({ select: 1, done: 'remove', count: 2, deleted: 0, skipped: 1, kept: 1 })
    expect((await listRemoved(db(), user.id)).sort()).toEqual([CODE_BOOK, PRIDE])
    expect(await raw`select id from user_books`).toEqual([{ id: mine }])
    expect(await deletions(user.id)).toEqual([])
  })

  it('counts a book that is gone, or another reader’s, as skipped rather than kept', async () => {
    const { user, cookie } = await signedInReader(db())
    const { user: bob } = await signedInReader(db())
    const gone = await readyEbook(raw, user.id)
    await raw`delete from user_books where id = ${gone}`
    const his = await readyEbook(raw, bob.id)
    const response = await post(cookie, [gone, his].map(privateBookSlug), { intent: 'remove' })
    expect(backAt(response)).toEqual({ select: 1, done: 'remove', count: 0, deleted: 0, skipped: 2, kept: 0 })
  })

  it('deletes the reader’s own books, articles and audiobooks with their audio, when they ask to', async () => {
    const { user, cookie } = await signedInReader(db())
    const { user: bob } = await signedInReader(db())
    const book = await readyEbook(raw, user.id)
    const article = await readyEbook(raw, user.id, { articleUrl: 'https://example.com/post' })
    const heard = await readyAudiobook(raw, user.id)
    const his = await readyEbook(raw, bob.id)
    const unticked = await readyEbook(raw, user.id)
    await makeBookDir(audiobooks, user.id, heard)
    const response = await post(cookie, [PRIDE, ...[book, article, heard, his].map(privateBookSlug)], {
      intent: 'remove',
      'delete-own': 'on',
    })
    expect(backAt(response)).toEqual({ select: 1, done: 'remove', count: 4, deleted: 3, skipped: 1, kept: 0 })
    expect(await listRemoved(db(), user.id)).toEqual([PRIDE])
    const left = await raw<{ id: string }[]>`select id from user_books`
    expect(left.map((row) => row.id).sort()).toEqual([his, unticked].sort())
    expect(existsSync(bookDir(audiobooks, user.id, heard))).toBe(false)
    expect((await deletions(user.id)).map((row) => row.book)).toEqual([book, article, heard])
    expect(await deletions(bob.id)).toEqual([])
  })
})

describe('downloading', () => {
  const downloads = (userId: number) => raw<{ detail: Record<string, unknown> }[]>`
    select detail from audit_events where user_id = ${userId} and event = 'book.downloaded'`
  const epubs = (count: number, userId: number) =>
    Promise.all(Array.from({ length: count }, (_, i) => readyEbook(raw, userId, { title: `Book ${i}` })))

  it('sends the reader’s own books and articles as one ZIP of EPUBs, each with a name of its own', async () => {
    const { user, cookie } = await signedInReader(db())
    const { user: bob } = await signedInReader(db())
    const first = await readyEbook(raw, user.id, { title: 'Field Notes' })
    const second = await readyEbook(raw, user.id, { title: 'Field notes!', author: 'Bo' })
    const article = await readyEbook(raw, user.id, { title: 'A Post', articleUrl: 'https://example.com/post' })
    const skipped = [
      await readyAudiobook(raw, user.id),
      await readyEbook(raw, user.id, { uploading: true }),
      await readyEbook(raw, bob.id),
    ]
    const response = await post(cookie, [PRIDE, ...[first, second, article, ...skipped].map(privateBookSlug)], {
      intent: 'download',
    })
    expect(response.status).toBe(200)
    const today = new Date().toISOString().slice(0, 10)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="folio-books-${today}.zip"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    const files = await readZip(bytes)
    expect([...files.keys()]).toEqual(['field-notes.epub', 'field-notes (2).epub', 'a-post.epub'])
    const authors = await Promise.all([...files.values()].map(async (file) => (await readEpub(file)).author))
    expect(authors).toEqual(['Ada', 'Bo', 'Ada'])

    const detail = { books: [first, second, article], bulk: true, bytes: bytes.length }
    expect(await downloads(user.id)).toEqual([{ detail }, { detail }, { detail }])
  })

  it('says so when none of the books has an EPUB, and spends nothing', async () => {
    const { user, cookie } = await signedInReader(db())
    const heard = privateBookSlug(await readyAudiobook(raw, user.id))
    const response = await post(cookie, [PRIDE, heard], { intent: 'download', back: '?sort=title' })
    expect(backAt(response)).toEqual({ sort: 'title', select: 1, error: 'no-epubs' })
    expect(await downloads(user.id)).toEqual([])
  })

  it('takes 30 books that have an EPUB, not counting the rest, and no more', async () => {
    const { user, cookie } = await signedInReader(db())
    const books = (await epubs(BOOK_DOWNLOAD_LIMIT.max + 1, user.id)).map(privateBookSlug)
    expect(backAt(await post(cookie, books, { intent: 'download' }))).toEqual({ select: 1, error: 'too-many' })
    expect(await downloads(user.id)).toEqual([])
    const response = await post(cookie, [PRIDE, ...books.slice(1)], { intent: 'download' })
    expect((await readZip(new Uint8Array(await response.arrayBuffer()))).size).toBe(BOOK_DOWNLOAD_LIMIT.max)
    expect(await downloads(user.id)).toHaveLength(BOOK_DOWNLOAD_LIMIT.max)
  })

  it('refuses the whole ZIP when it doesn’t fit in the hour, and says when it will', async () => {
    const { user, cookie } = await signedInReader(db())
    const earlier = new Date(Date.now() - 20 * 60_000)
    await spend(db(), user.id, 'book-download', BOOK_DOWNLOAD_LIMIT.max - 1, earlier)
    const books = (await epubs(2, user.id)).map(privateBookSlug)
    expect(backAt(await post(cookie, books, { intent: 'download' }))).toEqual({
      select: 1,
      error: 'rate',
      retry: new Date(earlier.getTime() + BOOK_DOWNLOAD_LIMIT.windowMs).toISOString(),
    })
    expect(await downloads(user.id)).toHaveLength(BOOK_DOWNLOAD_LIMIT.max - 1)
  })

  it('leaves out a book deleted while the ZIP is being sent', async () => {
    const { user, cookie } = await signedInReader(db())
    const [first, second, third] = await epubs(3, user.id)
    const response = await post(cookie, [first, second, third].map(String).map(privateBookSlug), { intent: 'download' })
    await raw`delete from user_books where id = ${second as string}`
    const files = await readZip(new Uint8Array(await response.arrayBuffer()))
    expect([...files.keys()]).toEqual(['book-0.epub', 'book-2.epub'])
  })

  it('keeps the units spent, with the bytes sent, when the reader stops the download', async () => {
    const { user, cookie } = await signedInReader(db())
    const books = (await epubs(2, user.id)).map(privateBookSlug)
    const response = await post(cookie, books, { intent: 'download' })
    const reader = response.body?.getReader()
    const first = await reader?.read()
    await reader?.cancel()
    const detail = { books: expect.any(Array), bulk: true, bytes: first?.value?.length }
    expect(await downloads(user.id)).toEqual([{ detail }, { detail }])
  })

  it('settles the units when the reader stops while a book is being built', async () => {
    const { user, cookie } = await signedInReader(db())
    const books = (await epubs(2, user.id)).map(privateBookSlug)
    const response = await post(cookie, books, { intent: 'download' })
    const reader = response.body?.getReader()
    const building = reader?.read()
    /** Lets the stream ask for the first book, whose rows then take longer to load than the cancel takes to come. */
    await new Promise((resolve) => setImmediate(resolve))
    await reader?.cancel()
    expect((await building)?.done).toBe(true)
    const detail = { books: expect.any(Array), bulk: true, bytes: expect.any(Number) }
    expect(await downloads(user.id)).toEqual([{ detail }, { detail }])
  })

  it('cuts the download short and logs it when a book can’t be built', async () => {
    const { user, cookie } = await signedInReader(db())
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const books = await epubs(2, user.id)
    const response = await post(cookie, books.map(privateBookSlug), { intent: 'download' })
    await raw`update user_book_chapters set pages = '[1]'::jsonb where book_id = ${books[1] as string}`
    await expect(response.arrayBuffer()).rejects.toThrow()
    expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringMatching(/^\[library bulk\] /)])
    const detail = { books, bulk: true, bytes: expect.any(Number) }
    expect(await downloads(user.id)).toEqual([{ detail }, { detail }])
  })
})
