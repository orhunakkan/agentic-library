import { afterAll, describe, expect, vi } from 'vitest'
import { it, raw } from '../../support/server/db-test'

vi.mock('~/shared/import/blocks.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/shared/import/blocks.ts')>()
  return { ...actual, checkChapterUpload: vi.fn(actual.checkChapterUpload) }
})

import { recordEvent } from '~/server/audit'

/** Sending webhooks is its own schedule's test's; here, only that a finished import asks for it. */
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

import { handleBooksForm, handleChapter, handleFinish, handleNewBook } from '~/server/book-actions'
import { imageBytesUsed, newImage, storeImage } from '~/server/book-images/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  articleUrls,
  countedArticles,
  countedBooks,
  deleteBook,
  finishImport,
  listArticles,
  listBooks,
  listSearchEntries,
  loadBookText,
  loadReaderBook,
  MAX_OWN_SEARCH_ENTRIES,
  setArchived,
  startImport,
  storeChapter,
  sweepStaleUploads,
  unshelvedIds,
} from '~/server/user-books'
import { nudgeWebhooks } from '~/server/webhooks/schedule'
import { privateBookSlug } from '~/shared/content/book-slug'
import { chapterPageHref } from '~/shared/content/navigation'
import { privateBookHref } from '~/shared/content/private-book'
import { checkChapterUpload } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { MAX_BOOK_HTML_BYTES } from '~/shared/import/limits'
import { countWords } from '~/shared/import/render'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { readyAudiobook, readyEbook } from '../../support/server/audiobooks'
import { PASSWORD_HASH } from '../../support/server/user-rows'
import { sessionCookie, testUser } from '../../support/server/users'

const db = () => getDb()
const META = { title: 'My Notes', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 2 }
const BODY = { title: 'My Notes', author: 'Ada', language: 'en', chapterCount: 2 }

afterAll(async () => {
  await closeDb()
})

/** A plain member: no grant and no subscription, so the limits here are every account's. */
const newUser = (username: string) => testUser(db(), username, PASSWORD_HASH, 'member')

/** Starts an import of `book` that the test needs to be allowed, under the default limits. */
async function started(userId: number, book: Parameters<typeof startImport>[2] = META) {
  const start = await startImport(db(), userId, book, new Date(), DEFAULT_LIMITS)
  if (!start.ok) throw new Error('could not start')
  return start
}

const formerStarterCopy = (userId: number) => raw`
  insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, starter)
  values (${userId}, 'Pride and Prejudice', 'Jane Austen', 'en-GB', 'ready', 1, now(), true)`

async function userWithBook(username: string) {
  const user = await newUser(username)
  const start = await started(user.id)
  await storeChapter(
    db(),
    user.id,
    start.id,
    0,
    { title: 'Getting Started', pages: ['<p>one</p>', '<p>two</p>'] },
    DEFAULT_LIMITS,
  )
  await storeChapter(db(), user.id, start.id, 1, { title: 'Getting started', pages: ['<p>three</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), user.id, start.id, null)).toBe('ok')
  return { user, bookId: start.id }
}

describe('importing', () => {
  it('gives a new account no book: its first listings are empty, and it is never marked as given the starter book', async () => {
    const user = await newUser('new')
    for (let i = 0; i < 2; i++) {
      expect(await listBooks(db(), user.id)).toEqual([])
      expect(await countedBooks(db(), user.id)).toBe(0)
    }
    const [row] = await raw<{ at: Date | null }[]>`select starter_book_at as at from users where id = ${user.id}`
    expect(row).toEqual({ at: null })
  })

  it('stores chapters with unique slugs, then lists the book once it is ready', async () => {
    const user = await newUser('reader')
    const start = await started(user.id)
    await storeChapter(db(), user.id, start.id, 0, { title: 'Intro', pages: ['<p>a</p>'] }, DEFAULT_LIMITS)
    expect(await listBooks(db(), user.id)).toEqual([])
    expect(await loadReaderBook(db(), user.id, start.id, 'intro', 0)).toBeNull()
    expect(await finishImport(db(), user.id, start.id, null)).toBe('incomplete')

    await storeChapter(db(), user.id, start.id, 1, { title: 'Intro', pages: ['<p>b</p>', '<p>c</p>'] }, DEFAULT_LIMITS)
    expect(await finishImport(db(), user.id, start.id, '203.0.113.5')).toBe('ok')
    expect(await finishImport(db(), user.id, start.id, null)).toBe('missing')

    const [book] = await listBooks(db(), user.id)
    expect(book).toMatchObject({ id: start.id, title: 'My Notes', chapterCount: 2, firstChapter: 'intro' })
    expect(book?.htmlBytes).toBe('<p>a</p><p>b</p><p>c</p>'.length)
    const reader = await loadReaderBook(db(), user.id, start.id, 'intro-2', 1)
    expect(reader?.chapters).toEqual([
      { slug: 'intro', title: 'Intro', pageCount: 1 },
      { slug: 'intro-2', title: 'Intro', pageCount: 2 },
    ])
    expect(reader?.html).toBe('<p>c</p>')
    expect((await loadReaderBook(db(), user.id, start.id, 'intro', 5))?.html).toBeNull()

    const [event] = await raw<{ event: string; detail: object }[]>`select event, detail from audit_events`
    expect(event).toEqual({ event: 'book.imported', detail: { bookId: start.id, chapters: 2, htmlBytes: 24 } })
  })

  it('stores the words on each page as the import counts them, and gives them to the reader', async () => {
    const user = await newUser('reader')
    const start = await started(user.id)
    const pages = ['<p>It’s a <em>well-known</em> truth.</p>', '<p>Two words</p>']
    await storeChapter(db(), user.id, start.id, 0, { title: 'One', pages: ['<p>old old old</p>'] }, DEFAULT_LIMITS)
    await storeChapter(db(), user.id, start.id, 0, { title: 'One', pages }, DEFAULT_LIMITS)
    await storeChapter(db(), user.id, start.id, 1, { title: 'Two', pages: ['<p>last</p>'] }, DEFAULT_LIMITS)
    expect(await raw`select page_words from user_book_chapters order by position`).toEqual([
      { page_words: pages.map(countWords) },
      { page_words: [1] },
    ])
    expect(await finishImport(db(), user.id, start.id, null)).toBe('ok')

    const reader = await loadReaderBook(db(), user.id, start.id, 'two', 0)
    expect(reader?.pageWords).toEqual([[4, 2], [1]])
  })

  it('gives the reader no counts for a chapter stored without them', async () => {
    const user = await newUser('reader')
    const start = await started(user.id, { ...META, chapterCount: 1 })
    await storeChapter(db(), user.id, start.id, 0, { title: 'One', pages: ['<p>a b</p>'] }, DEFAULT_LIMITS)
    await raw`update user_book_chapters set page_words = null`
    expect(await finishImport(db(), user.id, start.id, null)).toBe('ok')
    expect((await loadReaderBook(db(), user.id, start.id, 'one', 0))?.pageWords).toEqual([null])
  })

  it('leaves an article waiting for a summary only when its reader has the setting on, and a book never', async () => {
    const finished = async (userId: number, article?: { url: string }) => {
      const start = await startImport(db(), userId, { ...META, chapterCount: 1 }, new Date(), DEFAULT_LIMITS, article)
      if (!start.ok) throw new Error('could not start')
      await storeChapter(db(), userId, start.id, 0, { title: 'One', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
      expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
      const [row] = await raw<{ summary_state: string | null; summary_leased_until: Date | null }[]>`
        select summary_state, summary_leased_until from user_books where id = ${start.id}`
      return row
    }
    const user = await newUser('saver')
    expect(await finished(user.id, { url: 'https://a.test/off' })).toMatchObject({ summary_state: null })
    await raw`update users set summarise_articles = true where id = ${user.id}`
    expect(await finished(user.id, { url: 'https://a.test/on' })).toEqual({
      summary_state: 'pending',
      summary_leased_until: null,
    })
    expect(await finished(user.id)).toMatchObject({ summary_state: null })
  })

  it('waits for a change of the summaries setting under way, so an article finished after it follows it', async () => {
    const user = await newUser('changer')
    await raw`update users set summarise_articles = true where id = ${user.id}`
    const start = await startImport(db(), user.id, { ...META, chapterCount: 1 }, new Date(), DEFAULT_LIMITS, {
      url: 'https://a.test/racing',
    })
    if (!start.ok) throw new Error('could not start')
    await storeChapter(db(), user.id, start.id, 0, { title: 'One', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
    let finishing: Promise<unknown> = Promise.resolve()
    await raw.begin(async (tx) => {
      await tx`update users set summarise_articles = false where id = ${user.id}`
      finishing = finishImport(db(), user.id, start.id, null)
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(await finishing).toBe('ok')
    expect(await raw`select summary_state from user_books where id = ${start.id}`).toEqual([{ summary_state: null }])
  })

  it('stores the series and number a start carries, and lists them with the book', async () => {
    const user = await newUser('reader')
    const details = { ...NO_DETAILS, series: 'The Expanse', seriesNumber: 2 }
    const start = await started(user.id, { ...META, chapterCount: 1, details })
    await storeChapter(db(), user.id, start.id, 0, { title: 'One', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
    expect(await finishImport(db(), user.id, start.id, null)).toBe('ok')
    expect((await listBooks(db(), user.id))[0]?.details).toMatchObject({ series: 'The Expanse', seriesNumber: 2 })
  })

  it('counts a Japanese article’s words as its pages’ are counted, without its readings', async () => {
    const user = await newUser('reader')
    const meta = { ...META, language: 'ja', chapterCount: 1 }
    const start = await startImport(db(), user.id, meta, new Date(), DEFAULT_LIMITS, { url: 'https://a.test/post' })
    if (!start.ok) throw new Error('could not start')
    const page = `<p><ruby>漢字<rt data-highlight-skip>かんじ</rt></ruby>を読む。${'吾輩は猫である。'.repeat(100)}</p>`
    await storeChapter(db(), user.id, start.id, 0, { title: '記事', pages: [page, page] }, DEFAULT_LIMITS)
    expect(await finishImport(db(), user.id, start.id, null)).toBe('ok')
    expect((await listArticles(db(), user.id)).map((article) => article.words)).toEqual([2 * countWords(page)])
    expect(countWords(page)).toBe(353)
  })

  it('stores the page progression and text direction a start carries, and nulls when it carries none', async () => {
    const user = await newUser('reader')
    const directed = await started(user.id, { ...META, pageProgression: 'rtl', textDirection: 'rtl' })
    const plain = await started(user.id)
    const rows = await raw<{ id: string; page_progression: string | null; text_direction: string | null }[]>`
      select id, page_progression, text_direction from user_books where user_id = ${user.id}`
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(directed.id)).toMatchObject({ page_progression: 'rtl', text_direction: 'rtl' })
    expect(byId.get(plain.id)).toMatchObject({ page_progression: null, text_direction: null })
  })

  it('stores no series for an article, whatever its start carries', async () => {
    const user = await newUser('reader')
    const details = { ...NO_DETAILS, series: 'The Expanse', seriesNumber: 2 }
    const start = await startImport(db(), user.id, { ...META, details }, new Date(), DEFAULT_LIMITS, {
      url: 'https://a.test/post',
    })
    if (!start.ok) throw new Error('could not start')
    const [row] = await raw<{ series: string | null }[]>`select series from user_books where id = ${start.id}`
    expect(row?.series).toBeNull()
  })

  it('replaces a chapter sent again and refuses positions past the count', async () => {
    const user = await newUser('reader')
    const start = await started(user.id, { ...META, chapterCount: 1 })
    await storeChapter(db(), user.id, start.id, 0, { title: 'Old', pages: ['<p>old old old</p>'] }, DEFAULT_LIMITS)
    await storeChapter(db(), user.id, start.id, 0, { title: 'New', pages: ['<p>new</p>'] }, DEFAULT_LIMITS)
    expect(
      await storeChapter(db(), user.id, start.id, 1, { title: 'Extra', pages: ['<p>x</p>'] }, DEFAULT_LIMITS),
    ).toBe('position')
    const [row] = await raw`select html_bytes from user_books`
    expect(Number(row?.html_bytes)).toBe('<p>new</p>'.length)
    expect(await raw`select slug, title from user_book_chapters`).toEqual([{ slug: 'new', title: 'New' }])
  })

  it('counts rendered HTML against the 8 MB book limit', async () => {
    const user = await newUser('reader')
    const start = await started(user.id, { ...META, chapterCount: 3 })
    const half = 'x'.repeat(MAX_BOOK_HTML_BYTES / 2)
    expect(await storeChapter(db(), user.id, start.id, 0, { title: 'A', pages: [half] }, DEFAULT_LIMITS)).toBe('ok')
    expect(await storeChapter(db(), user.id, start.id, 1, { title: 'B', pages: [half] }, DEFAULT_LIMITS)).toBe('ok')
    expect(await storeChapter(db(), user.id, start.id, 2, { title: 'C', pages: ['x'] }, DEFAULT_LIMITS)).toBe('too-big')
    expect(await storeChapter(db(), user.id, start.id, 1, { title: 'B', pages: ['small'] }, DEFAULT_LIMITS)).toBe('ok')
    expect(await storeChapter(db(), user.id, start.id, 2, { title: 'C', pages: ['x'] }, DEFAULT_LIMITS)).toBe('ok')
  })

  it('holds an article to the article text cap, and deletes one that goes over with its chapters and pictures', async () => {
    const limits = { ...DEFAULT_LIMITS, articleTextBytes: 100 }
    const user = await newUser('reader')
    const startArticle = async (url: string, chapterCount: number, images = { count: 0, bytes: 0 }) => {
      const start = await startImport(db(), user.id, { ...META, chapterCount, images }, new Date(), DEFAULT_LIMITS, {
        url,
      })
      if (!start.ok) throw new Error('could not start')
      return start.id
    }

    const fits = await startArticle('https://a.test/fits', 1)
    expect(await storeChapter(db(), user.id, fits, 0, { title: 'A', pages: ['x'.repeat(100)] }, limits)).toBe('ok')
    expect(await finishImport(db(), user.id, fits, null)).toBe('ok')
    const kept = { pictures: await imageBytesUsed(db(), user.id), articles: await countedArticles(db(), user.id) }

    const over = await startArticle('https://a.test/over', 2, { count: 1, bytes: 500 })
    const picture = newImage(new Uint8Array(500), { type: 'image/png', width: 10, height: 10 })
    expect(await storeImage(db(), user.id, over, 1, picture, DEFAULT_LIMITS)).toBe('ok')
    expect(await storeChapter(db(), user.id, over, 0, { title: 'A', pages: ['x'.repeat(60)] }, limits)).toBe('ok')
    expect(await imageBytesUsed(db(), user.id)).toBe(kept.pictures + 500)
    expect(await storeChapter(db(), user.id, over, 1, { title: 'B', pages: ['x'.repeat(41)] }, limits)).toBe(
      'article-too-big',
    )
    expect(await raw`select 1 from user_books where id = ${over}`).toHaveLength(0)
    expect(await raw`select 1 from user_book_chapters where book_id = ${over}`).toHaveLength(0)
    expect(await raw`select 1 from user_book_images where book_id = ${over}`).toHaveLength(0)
    expect(await imageBytesUsed(db(), user.id)).toBe(kept.pictures)
    expect(await countedArticles(db(), user.id)).toBe(kept.articles)

    const book = await started(user.id, { ...META, chapterCount: 1 })
    expect(await storeChapter(db(), user.id, book.id, 0, { title: 'A', pages: ['x'.repeat(101)] }, limits)).toBe('ok')
  })

  it('lets a reader over a lowered picture limit import a book with no pictures, refuses one with any, and delete', async () => {
    const user = await newUser('reader')
    const pictured = await started(user.id, { ...META, images: { count: 1, bytes: 1000 } })
    const picture = newImage(new Uint8Array(1000), { type: 'image/png', width: 10, height: 10 })
    expect(await storeImage(db(), user.id, pictured.id, 1, picture, DEFAULT_LIMITS)).toBe('ok')
    const lowered = { ...DEFAULT_LIMITS, userPictureBytes: 500 }
    expect(await startImport(db(), user.id, META, new Date(), lowered)).toMatchObject({ ok: true, imageBytesLeft: 0 })
    expect(await startImport(db(), user.id, { ...META, images: { count: 1, bytes: 1 } }, new Date(), lowered)).toEqual({
      ok: false,
      reason: 'room',
      max: 500,
    })
    expect(await deleteBook(db(), user.id, pictured.id)).toBe(true)
    expect(await imageBytesUsed(db(), user.id)).toBe(0)
  })

  it('allows as many books per user as the limit, counting unfinished ones', async () => {
    const limits = { ...DEFAULT_LIMITS, books: 2 }
    const user = await newUser('reader')
    const other = await newUser('other')
    for (let i = 0; i < 2; i++) expect((await startImport(db(), user.id, META, new Date(), limits)).ok).toBe(true)
    expect(await startImport(db(), user.id, META, new Date(), limits)).toEqual({ ok: false, reason: 'quota', max: 2 })
    expect((await startImport(db(), other.id, META, new Date(), limits)).ok).toBe(true)
  })

  it('counts a former starter copy toward the limit like any book', async () => {
    const limits = { ...DEFAULT_LIMITS, books: 2 }
    const user = await newUser('reader')
    await formerStarterCopy(user.id)
    expect(await countedBooks(db(), user.id)).toBe(1)
    expect((await startImport(db(), user.id, META, new Date(), limits)).ok).toBe(true)
    expect(await startImport(db(), user.id, META, new Date(), limits)).toEqual({ ok: false, reason: 'quota', max: 2 })
  })

  it('keeps every book of a reader over a lowered limit, lets them delete one, and refuses only new imports', async () => {
    const user = await newUser('reader')
    const ids: string[] = []
    for (let i = 0; i < 3; i++) ids.push((await started(user.id)).id)
    const lowered = { ...DEFAULT_LIMITS, books: 2 }
    expect(await countedBooks(db(), user.id)).toBe(3)
    expect(await startImport(db(), user.id, META, new Date(), lowered)).toEqual({ ok: false, reason: 'quota', max: 2 })
    expect(await deleteBook(db(), user.id, ids[0] ?? '')).toBe(true)
    expect(await countedBooks(db(), user.id)).toBe(2)
    expect(await startImport(db(), user.id, META, new Date(), lowered)).toEqual({ ok: false, reason: 'quota', max: 2 })
  })

  it('allows 10 finished imports an hour', async () => {
    const user = await newUser('reader')
    for (let i = 0; i < 10; i++) await recordEvent(db(), 'book.imported', { userId: user.id })
    await raw`update audit_events set at = now() - make_interval(mins => 50 - (id % 10)::int)`
    const [oldest] = await raw<{ at: Date }[]>`select min(at) as at from audit_events`
    expect(await startImport(db(), user.id, META, new Date(), DEFAULT_LIMITS)).toEqual({
      ok: false,
      reason: 'rate',
      retryAt: new Date((oldest?.at.getTime() ?? 0) + 60 * 60_000),
    })
    await raw`update audit_events set at = now() - interval '61 minutes'`
    expect((await startImport(db(), user.id, META, new Date(), DEFAULT_LIMITS)).ok).toBe(true)
  })

  it('sweeps uploads still unfinished after 24 hours on the next import, and only that user’s', async () => {
    const user = await newUser('reader')
    const other = await newUser('other')
    const stale = await started(user.id)
    const fresh = await started(user.id)
    const othersStale = await started(other.id)
    await raw`update user_books set created_at = now() - interval '25 hours' where id in ${raw([stale.id, othersStale.id])}`
    const { bookId: ready } = await userWithBook('third')
    await raw`update user_books set created_at = now() - interval '30 days' where id = ${ready}`

    await startImport(db(), user.id, META, new Date(), DEFAULT_LIMITS)
    const ids = (await raw<{ id: string }[]>`select id from user_books`).map((r) => r.id)
    expect(ids).not.toContain(stale.id)
    expect(ids).toContain(fresh.id)
    expect(ids).toContain(othersStale.id)
    expect(ids).toContain(ready)
    expect(await sweepStaleUploads(db(), other.id)).toBe(1)
  })
})

describe('an article saved from one address twice at once', () => {
  /** An article uploaded up to its last step, as when two saves of one address run side by side. */
  async function uploaded(userId: number) {
    const article = { url: 'https://example.com/post' }
    const book = { title: 'Post', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 }
    const start = await startImport(db(), userId, book, new Date(), DEFAULT_LIMITS, article)
    if (!start.ok) throw new Error(start.reason)
    await storeChapter(db(), userId, start.id, 0, { title: 'Post', pages: ['<p>a</p>'] }, DEFAULT_LIMITS)
    return start.id
  }

  it('is one article when both finish once per address, the later naming the one kept', async () => {
    const user = await newUser('reader')
    const ids = [await uploaded(user.id), await uploaded(user.id)]
    const options = { detail: { via: 'api' }, oncePerAddress: true }
    const results = await Promise.all(ids.map((id) => finishImport(db(), user.id, id, null, options)))
    const kept = ids[results.indexOf('ok')]
    expect(results.filter((result) => result !== 'ok')).toEqual([{ exists: kept }])
    expect(await raw`select id from user_books`).toEqual([{ id: kept }])
    const events = await raw`select detail from audit_events where event = 'article.saved'`
    expect(events.map((event) => event.detail)).toEqual([{ id: kept, pictures: 0, via: 'api' }])
  })

  it('stays two when the app finishes them, as its reader may mean to keep both', async () => {
    const user = await newUser('reader')
    for (const id of [await uploaded(user.id), await uploaded(user.id)])
      expect(await finishImport(db(), user.id, id, null)).toBe('ok')
    expect(await raw`select id from user_books`).toHaveLength(2)
  })
})

describe('owner isolation', () => {
  it('never shows, reads, changes or deletes another user’s book', async () => {
    const { user: alice, bookId } = await userWithBook('alice')
    const bob = await newUser('bob')
    expect(await listBooks(db(), bob.id)).toEqual([])
    expect(await loadReaderBook(db(), bob.id, bookId, 'getting-started', 0)).toBeNull()
    expect(await loadBookText(db(), bob.id, bookId)).toBeNull()
    expect(await deleteBook(db(), bob.id, bookId)).toBe(false)

    const upload = await started(alice.id)
    expect(
      await storeChapter(db(), bob.id, upload.id, 0, { title: 'Bob was here', pages: ['<p>x</p>'] }, DEFAULT_LIMITS),
    ).toBe('missing')
    expect(await finishImport(db(), bob.id, upload.id, null)).toBe('missing')
    expect(await raw`select 1 from user_book_chapters where title = 'Bob was here'`).toHaveLength(0)

    expect(await loadBookText(db(), alice.id, bookId)).toHaveLength(2)
  })
})

describe('articleUrls', () => {
  it('maps each of the reader’s saved articles among the ids to its address, and leaves out books and others’ articles', async () => {
    const { user: alice, bookId } = await userWithBook('alice')
    const bob = await newUser('bob')
    const article = (userId: number, url: string) => raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, status, ready_at, article_url)
      values (${userId}, 'Saved', 'A. Writer', 'en', 1, 'ready', now(), ${url}) returning id`
    const [mine] = await article(alice.id, 'https://news.test/mine')
    const [theirs] = await article(bob.id, 'https://news.test/theirs')
    const ids = [mine?.id ?? '', theirs?.id ?? '', bookId]
    expect(await articleUrls(db(), alice.id, ids)).toEqual(new Map([[mine?.id, 'https://news.test/mine']]))
    expect(await articleUrls(db(), alice.id, [])).toEqual(new Map())
  })
})

describe('unshelvedIds', () => {
  it('names the books, or the articles, on no shelf and not asked about, newest first', async () => {
    const { id: userId } = await newUser('sorter')
    const { id: other } = await newUser('other')
    await readyEbook(raw, other)
    await readyEbook(raw, userId, { uploading: true })
    const audiobook = await readyAudiobook(raw, userId)
    const [older, newer, shelved, asked] = await Promise.all([1, 2, 3, 4].map(() => readyEbook(raw, userId)))
    await raw`update user_books set ready_at = now() - interval '1 day' where id = ${audiobook}`
    await raw`update user_books set ready_at = now() - interval '2 days' where id = ${older ?? ''}`
    await raw`
      with made as (insert into shelves (user_id, name, name_key) values (${userId}, 'Trade', 'trade') returning id)
      insert into shelf_books (shelf_id, user_id, user_book_id) select id, ${userId}, ${shelved ?? ''} from made`
    await raw`insert into organise_items (user_id, user_book_id, state) values (${userId}, ${asked ?? ''}, 'settled')`
    expect(await unshelvedIds(db(), userId, 'books')).toEqual([newer, audiobook, older])

    const article = (n: number) => readyEbook(raw, userId, { articleUrl: `https://news.test/${n}` })
    const [archived, suggested, pending, failed] = await Promise.all([1, 2, 3, 4].map(article))
    await raw`
      update user_books set archived_at = now(), ready_at = now() - interval '1 day' where id = ${archived ?? ''}`
    await raw`update user_books set suggested_shelves = '{Trade}' where id = ${suggested ?? ''}`
    await raw`update user_books set summary_state = 'pending' where id = ${pending ?? ''}`
    await raw`update user_books set summary_state = 'failed' where id = ${failed ?? ''}`
    expect(await unshelvedIds(db(), userId, 'articles')).toEqual([failed, archived])
  })
})

describe('the inbox and the archive', () => {
  /** A ready article saved at `readyAt`, archived at `archivedAt` when one is given. */
  const article = async (userId: number, url: string, readyAt: string, archivedAt: string | null = null) => {
    const [row] = await raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, status, ready_at, article_url, archived_at)
      values (${userId}, ${url}, 'A. Writer', 'en', 1, 'ready', ${readyAt}, ${url}, ${archivedAt}) returning id`
    return row?.id ?? ''
  }
  const archivedAt = async (id: string) =>
    (await raw<{ archived_at: Date | null }[]>`select archived_at from user_books where id = ${id}`)[0]?.archived_at

  it('lists every article, the inbox alone or the archive alone, newest saved first', async () => {
    const reader = await newUser('reader')
    const older = await article(reader.id, 'https://a.test/older', '2026-01-01', '2026-03-01')
    const newer = await article(reader.id, 'https://a.test/newer', '2026-02-01')
    const kept = await article(reader.id, 'https://a.test/kept', '2026-01-15')
    const ids = async (options?: { archived?: boolean }) =>
      (await listArticles(db(), reader.id, options)).map((a) => a.id)
    expect(await ids()).toEqual([newer, kept, older])
    expect(await ids({})).toEqual([newer, kept, older])
    expect(await ids({ archived: false })).toEqual([newer, kept])
    expect(await ids({ archived: true })).toEqual([older])
    const [archived] = await listArticles(db(), reader.id, { archived: true })
    expect(archived?.archivedAt).toEqual(new Date('2026-03-01'))
    expect((await listArticles(db(), reader.id, { archived: false }))[0]?.archivedAt).toBeNull()
  })

  it('archives the reader’s article once, keeping its first date, and moves it back', async () => {
    const reader = await newUser('reader')
    const id = await article(reader.id, 'https://a.test/x', '2026-01-01')
    expect(await setArchived(db(), reader.id, id, true)).toBe(true)
    const first = await archivedAt(id)
    expect(first).toBeInstanceOf(Date)
    await raw`select pg_sleep(0.01)`
    expect(await setArchived(db(), reader.id, id, true)).toBe(true)
    expect(await archivedAt(id)).toEqual(first)
    expect(await setArchived(db(), reader.id, id, false)).toBe(true)
    expect(await archivedAt(id)).toBeNull()
    expect(await setArchived(db(), reader.id, id, false)).toBe(true)
  })

  it('archives no book, no article still saving, and no other reader’s article', async () => {
    const { user: alice, bookId } = await userWithBook('alice')
    expect(await setArchived(db(), alice.id, bookId, true)).toBe(false)
    expect(await archivedAt(bookId)).toBeNull()
    const [saving] = await raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, article_url)
      values (${alice.id}, 'Saving', 'a', 'en', 1, 'https://a.test/saving') returning id`
    expect(await setArchived(db(), alice.id, saving?.id ?? '', true)).toBe(false)
    const bob = await newUser('bob')
    const theirs = await article(bob.id, 'https://a.test/theirs', '2026-01-01')
    expect(await setArchived(db(), alice.id, theirs, true)).toBe(false)
    expect(await archivedAt(theirs)).toBeNull()
  })
})

describe('the search palette’s entries', () => {
  /** A book inserted directly, ready at `readyAt` unless still uploading, with a chapter row for each title. */
  async function bookWith(
    userId: number,
    book: {
      title: string
      author: string
      readyAt: string
      kind?: 'book' | 'audiobook' | 'article'
      status?: 'ready' | 'uploading'
      chapters?: string[]
    },
  ) {
    const chapters = book.chapters ?? []
    const [row] = await raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, format, article_url)
      values (${userId}, ${book.title}, ${book.author}, 'en', ${book.status ?? 'ready'}, ${Math.max(1, chapters.length)},
        ${book.readyAt}, ${book.kind === 'audiobook' ? 'audio' : null},
        ${book.kind === 'article' ? 'https://example.org/article' : null})
      returning id`
    if (!row) throw new Error('no book')
    for (const [position, title] of chapters.entries()) {
      await raw`insert into user_book_chapters (book_id, position, slug, title, pages)
        values (${row.id}, ${position}, ${`chapter-${position + 1}`}, ${title}, ${raw.json(['<p>text</p>'])})`
    }
    return row.id
  }

  const chapterHref = (bookId: string, n: number) => chapterPageHref(privateBookSlug(bookId), `chapter-${n}`, 1)

  it('lists each ready book newest first, with its chapters in order after it', async () => {
    const user = await newUser('reader')
    const older = await bookWith(user.id, {
      title: 'Emma',
      author: 'Jane Austen',
      readyAt: '2026-01-01T00:00:00Z',
      chapters: ['Volume I', 'Volume II'],
    })
    const newer = await bookWith(user.id, {
      title: 'Middlemarch',
      author: 'George Eliot',
      readyAt: '2026-02-01T00:00:00Z',
      chapters: ['Prelude'],
    })
    expect(await listSearchEntries(db(), user.id)).toEqual([
      { kind: 'book', title: 'Middlemarch', context: 'George Eliot', href: privateBookHref(newer) },
      { kind: 'chapter', title: 'Prelude', context: 'Middlemarch', href: chapterHref(newer, 1) },
      { kind: 'book', title: 'Emma', context: 'Jane Austen', href: privateBookHref(older) },
      { kind: 'chapter', title: 'Volume I', context: 'Emma', href: chapterHref(older, 1) },
      { kind: 'chapter', title: 'Volume II', context: 'Emma', href: chapterHref(older, 2) },
    ])
  })

  it('lists an article and an audiobook as a book alone, without their chapters', async () => {
    const user = await newUser('reader')
    const article = await bookWith(user.id, {
      title: 'On Reading',
      author: 'Ada',
      readyAt: '2026-02-01T00:00:00Z',
      kind: 'article',
      chapters: ['On Reading'],
    })
    const audiobook = await bookWith(user.id, {
      title: 'Walden, read aloud',
      author: 'Henry David Thoreau',
      readyAt: '2026-01-01T00:00:00Z',
      kind: 'audiobook',
      /** An audiobook's chapters live with its audio; a stray text chapter row is still not listed. */
      chapters: ['Economy'],
    })
    expect(await listSearchEntries(db(), user.id)).toEqual([
      { kind: 'book', title: 'On Reading', context: 'Ada', href: privateBookHref(article) },
      { kind: 'book', title: 'Walden, read aloud', context: 'Henry David Thoreau', href: privateBookHref(audiobook) },
    ])
  })

  it('leaves out a book still uploading', async () => {
    const user = await newUser('reader')
    await bookWith(user.id, {
      title: 'Half There',
      author: 'Ada',
      readyAt: '2026-01-01T00:00:00Z',
      status: 'uploading',
      chapters: ['One'],
    })
    expect(await listSearchEntries(db(), user.id)).toEqual([])
  })

  it('never lists another reader’s books', async () => {
    const owner = await newUser('owner')
    const other = await newUser('other')
    await bookWith(owner.id, {
      title: 'Private Notes',
      author: 'Owner',
      readyAt: '2026-01-01T00:00:00Z',
      chapters: ['One'],
    })
    expect(await listSearchEntries(db(), other.id)).toEqual([])
    expect(await listSearchEntries(db(), owner.id)).toHaveLength(2)
  })

  it(`stops at ${MAX_OWN_SEARCH_ENTRIES} entries`, async () => {
    const user = await newUser('reader')
    const [row] = await raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, status, chapter_count, ready_at)
      values (${user.id}, 'Long Book', 'Ada', 'en', 'ready', 1000, now()) returning id`
    if (!row) throw new Error('no book')
    await raw`insert into user_book_chapters (book_id, position, slug, title, pages)
      select ${row.id}, n, 'chapter-' || (n + 1), 'Chapter ' || (n + 1), '["<p>text</p>"]'::jsonb
      from generate_series(0, ${MAX_OWN_SEARCH_ENTRIES + 99}) as n`
    const entries = await listSearchEntries(db(), user.id)
    expect(entries).toHaveLength(MAX_OWN_SEARCH_ENTRIES)
    expect(entries[0]).toMatchObject({ kind: 'book', title: 'Long Book' })
    expect(entries.at(-1)).toMatchObject({ kind: 'chapter', title: `Chapter ${MAX_OWN_SEARCH_ENTRIES - 1}` })
  })
})

describe('deleting', () => {
  it('removes the book and its chapters at once, and the user’s books with the user', async () => {
    const { user, bookId } = await userWithBook('reader')
    expect(await deleteBook(db(), user.id, bookId)).toBe(true)
    expect(await raw`select 1 from user_book_chapters`).toHaveLength(0)

    const second = await userWithBook('second')
    await raw`delete from users where id = ${second.user.id}`
    expect(await raw`select 1 from user_books`).toHaveLength(0)
    expect(await raw`select 1 from user_book_chapters`).toHaveLength(0)
  })
})

describe('the upload endpoints', () => {
  const origin = getConfig().appOrigin

  async function signedIn(username: string) {
    const user = await newUser(username)
    return { user, cookie: await sessionCookie(db(), user.id) }
  }

  const post = (cookie: string | null, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${origin}/account/books/x`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  /** Starts an import through the endpoint, and gives the new book's id. */
  const newBookId = async (cookie: string, body: object = BODY) =>
    ((await (await handleNewBook(post(cookie, body))).json()) as { id: string }).id

  const chapter = { title: 'Only', blocks: [{ type: 'paragraph', runs: [{ text: '<b>escaped</b>' }] }] }

  it('runs an import end to end and renders the blocks on the server', async () => {
    const { cookie } = await signedIn('reader')
    const start = await handleNewBook(post(cookie, { ...BODY, chapterCount: 1 }))
    expect(start.status).toBe(201)
    expect(start.headers.get('cache-control')).toBe('private, no-store')
    const { id } = (await start.json()) as { id: string }
    expect((await handleChapter(post(cookie, chapter), id, '0')).status).toBe(200)
    expect((await handleFinish(post(cookie, {}), id)).status).toBe(200)
    expect(nudgeWebhooks).toHaveBeenCalledOnce()
    const [page] = await raw<{ pages: string[] }[]>`select pages from user_book_chapters`
    expect(page?.pages).toEqual(['<p>&lt;b&gt;escaped&lt;/b&gt;</p>'])
  })

  it('stores a listing’s Run code language as the pre’s data-lang, and refuses any other', async () => {
    const { cookie } = await signedIn('reader')
    const id = await newBookId(cookie, { ...BODY, chapterCount: 1 })
    const listing = (lang?: unknown) => ({
      title: 'Code',
      blocks: [lang === undefined ? { type: 'code', text: 'let a = 1' } : { type: 'code', text: 'let a = 1', lang }],
    })
    for (const lang of ['ruby', '"><script>']) {
      const refused = await handleChapter(post(cookie, listing(lang)), id, '0')
      expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([400, 'invalid'])
    }
    expect((await handleChapter(post(cookie, listing('javascript')), id, '0')).status).toBe(200)
    const pages = async () => (await raw<{ pages: string[] }[]>`select pages from user_book_chapters`)[0]?.pages
    expect(await pages()).toEqual(['<pre data-lang="javascript">let a = 1</pre>'])
    expect((await handleChapter(post(cookie, listing()), id, '0')).status).toBe(200)
    expect(await pages()).toEqual(['<pre>let a = 1</pre>'])
  })

  it('refuses HTML, unknown fields and a chapter over its cap (413 request-too-large)', async () => {
    const { cookie } = await signedIn('reader')
    const id = await newBookId(cookie)
    const status = async (request: Request) => {
      const response = await handleChapter(request, id, '0')
      return [response.status, ((await response.json()) as { error?: string }).error]
    }
    expect(await status(post(cookie, { title: 'x', html: '<script>' }))).toEqual([400, 'invalid'])
    expect(await status(post(cookie, { title: 'x', blocks: [{ type: 'html', html: '<p>' }] }))).toEqual([
      400,
      'invalid',
    ])
    expect(await status(post(cookie, { title: 'x', blocks: [] }))).toEqual([400, 'empty'])
    expect(await status(post(cookie, 'not json'))).toEqual([400, 'invalid'])
    const huge = { title: 'x', blocks: [{ type: 'code', text: 'x'.repeat(950_000) }] }
    expect(await status(post(cookie, huge))).toEqual([413, 'request-too-large'])
  })

  it('answers 500 failed, logged, when the chapter check fails other than by refusing', async () => {
    const { cookie } = await signedIn('reader')
    const id = await newBookId(cookie)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(checkChapterUpload).mockImplementationOnce(() => {
      throw new Error('the check broke')
    })
    try {
      const response = await handleChapter(post(cookie, chapter), id, '0')
      expect([response.status, await response.json()]).toEqual([500, { error: 'failed' }])
      expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[book import chapter\] Error: the check broke/)
    } finally {
      errors.mockRestore()
    }
  })

  it('answers 404 to another user, to no session and to unknown ids, and lets only the owner delete', async () => {
    const alice = await signedIn('alice')
    const bob = await signedIn('bob')
    const id = await newBookId(alice.cookie)
    expect((await handleChapter(post(bob.cookie, chapter), id, '0')).status).toBe(404)
    expect((await handleChapter(post(null, chapter), id, '0')).status).toBe(404)
    expect((await handleChapter(post(alice.cookie, chapter), 'not-a-uuid', '0')).status).toBe(404)
    expect((await handleFinish(post(bob.cookie, {}), id)).status).toBe(404)
    expect((await handleNewBook(post(null, BODY))).status).toBe(401)

    const form = (cookie: string) =>
      new Request(`${origin}/account/books`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ intent: 'delete', id }),
      })
    expect((await handleBooksForm(form(bob.cookie))).headers.get('location')).toBe('/account/books?error=missing')
    const keep = new Request(`${origin}/account/books`, {
      method: 'POST',
      headers: { origin, cookie: alice.cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ intent: 'keep', id }),
    })
    expect((await handleBooksForm(keep)).headers.get('location')).toBe('/account/books?error=invalid')
    expect((await handleBooksForm(form(alice.cookie))).headers.get('location')).toBe('/account/books?status=deleted')
    expect(await raw`select 1 from user_books`).toHaveLength(0)
    expect(
      await raw`select 1 from audit_events where user_id = ${alice.user.id} and event = 'book.deleted'`,
    ).toHaveLength(1)
  })

  it('turns looking new books up by title on and off, and records only a change', async () => {
    const { user, cookie } = await signedIn('asker')
    const send = async (intent: string) => {
      const request = new Request(`${origin}/account/books`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ intent }),
      })
      const [row] = await raw<{ on: boolean }[]>`select look_up_titles as on from users where id = ${user.id}`
      const before = row?.on
      const at = (await handleBooksForm(request)).headers.get('location')
      const [after] = await raw<{ on: boolean }[]>`select look_up_titles as on from users where id = ${user.id}`
      return [before, at, after?.on]
    }
    expect(await send('title-lookup-on')).toEqual([false, '/account/books?status=title-lookup-on', true])
    expect(await send('title-lookup-on')).toEqual([true, '/account/books?status=title-lookup-on', true])
    expect(await send('title-lookup-off')).toEqual([true, '/account/books?status=title-lookup-off', false])
    const recorded = await raw<{ detail: unknown }[]>`
      select detail from audit_events where user_id = ${user.id} and event = 'book.title_lookup_changed' order by id`
    expect(recorded.map(({ detail }) => detail)).toEqual([{ on: true }, { on: false }])
  })

  it('lets a plain member import 25 books, and answers the 26th with the limit and no plan', async () => {
    const { cookie } = await signedIn('member')
    for (let i = 0; i < getConfig().limits.books; i++)
      expect((await handleNewBook(post(cookie, BODY))).status).toBe(201)
    const next = await handleNewBook(post(cookie, BODY))
    expect([next.status, await next.json()]).toEqual([409, { error: 'quota', scope: 'books', max: 25 }])
  })

  it('lets a reader at the limit import again once they delete a book, and keep and read the rest', async () => {
    const { user, cookie } = await signedIn('full')
    const ids: string[] = []
    for (let i = 0; i < getConfig().limits.books; i++) {
      const start = await started(user.id, { ...META, chapterCount: 1 })
      if (i < 2) {
        await storeChapter(db(), user.id, start.id, 0, { title: 'Only', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
        await finishImport(db(), user.id, start.id, null)
      }
      ids.push(start.id)
    }
    expect((await handleNewBook(post(cookie, BODY))).status).toBe(409)
    expect(await loadReaderBook(db(), user.id, ids[1] ?? '', 'only', 0)).not.toBeNull()
    expect(await deleteBook(db(), user.id, ids[0] ?? '')).toBe(true)
    expect((await handleNewBook(post(cookie, BODY))).status).toBe(201)
    expect(await countedBooks(db(), user.id)).toBe(getConfig().limits.books)
  })

  it('counts a former starter copy, so 24 imports beside it are 25, and refuses only the next', async () => {
    const { user, cookie } = await signedIn('kept')
    await formerStarterCopy(user.id)
    await raw`
      insert into user_books (user_id, title, author, language, status, chapter_count, ready_at)
      select ${user.id}, 'Mine', 'Ada', 'en', 'ready', 1, now() from generate_series(1, ${getConfig().limits.books - 2})`
    expect(await countedBooks(db(), user.id)).toBe(getConfig().limits.books - 1)
    expect((await handleNewBook(post(cookie, BODY))).status).toBe(201)
    expect(await countedBooks(db(), user.id)).toBe(getConfig().limits.books)
    const next = await handleNewBook(post(cookie, BODY))
    expect([next.status, await next.json()]).toEqual([
      409,
      { error: 'quota', scope: 'books', max: getConfig().limits.books },
    ])
    expect((await listBooks(db(), user.id)).filter((b) => b.title === 'Pride and Prejudice')).toHaveLength(1)
  })

  it('says quota and rate for the limits', async () => {
    const { user, cookie } = await signedIn('reader')
    for (let i = 0; i < 10; i++) await recordEvent(db(), 'book.imported', { userId: user.id })
    await raw`update audit_events set at = now() - make_interval(mins => 30 + (id % 10)::int)`
    const [oldest] = await raw<{ at: Date }[]>`select min(at) as at from audit_events`
    const rate = await handleNewBook(post(cookie, BODY))
    expect([rate.status, await rate.json()]).toEqual([
      429,
      { error: 'rate', retryAt: new Date((oldest?.at.getTime() ?? 0) + 60 * 60_000).toISOString() },
    ])
    await raw`delete from audit_events`
    for (let i = 0; i < getConfig().limits.books; i++)
      await startImport(db(), user.id, META, new Date(), DEFAULT_LIMITS)
    const quota = await handleNewBook(post(cookie, BODY))
    expect([quota.status, await quota.json()]).toEqual([
      409,
      { error: 'quota', scope: 'books', max: getConfig().limits.books },
    ])
  })
})
