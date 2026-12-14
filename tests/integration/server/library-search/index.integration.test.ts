import { afterAll, describe, expect, vi } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { indexMissing } from '~/server/library-search/index'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newReader = (username: string) => testUser(db(), username, PASSWORD_HASH, 'member')

async function uploading(userId: number, chapterCount = 1) {
  const start = await startImport(
    db(),
    userId,
    { title: 'Essays', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  return start.id
}

const store = (userId: number, bookId: string, position: number, pages: string[]) =>
  storeChapter(db(), userId, bookId, position, { title: `Chapter ${position + 1}`, pages }, DEFAULT_LIMITS)

interface PageRow {
  position: number
  page: number
  body: string
  search: string
}

const pagesOf = (bookId: string) => raw<PageRow[]>`
  select position, page, body, search::text as search from user_book_pages
  where book_id = ${bookId} order by position, page`

const rowCount = async () => Number((await raw<{ n: string }[]>`select count(*) as n from user_book_pages`)[0]?.n)

describe('storing a chapter', () => {
  it('indexes each page’s text, with folded lexemes, and a re-sent chapter replaces its rows', async () => {
    const reader = await newReader('indexer')
    const bookId = await uploading(reader.id)
    expect(await store(reader.id, bookId, 0, ['<p>A <b>Café</b> &amp; Self-Reliance.</p>', '<p>Next page.</p>'])).toBe(
      'ok',
    )
    const rows = await pagesOf(bookId)
    expect(rows.map((r) => [r.position, r.page, r.body])).toEqual([
      [0, 1, 'A Café & Self-Reliance.'],
      [0, 2, 'Next page.'],
    ])
    expect(rows[0]?.search).toContain("'cafe'")
    expect(rows[0]?.search).not.toContain('café')
    expect(rows[0]?.search).toContain("'reliance'")

    expect(await store(reader.id, bookId, 0, ['<p>Only one now.</p>'])).toBe('ok')
    expect((await pagesOf(bookId)).map((r) => [r.page, r.body])).toEqual([[1, 'Only one now.']])
  })

  it('indexes words as the query splits them, not as Postgres’s parser groups hosts, numbers and tags', async () => {
    const reader = await newReader('split-words')
    const bookId = await uploading(reader.id)
    await store(reader.id, bookId, 0, ['<p>See example.com, a@b.org, /usr/bin, 3.14 and List&lt;String&gt;.</p>'])
    const [row] = await raw<{ lexemes: string[] }[]>`
      select tsvector_to_array(search) as lexemes from user_book_pages where book_id = ${bookId}`
    expect(row?.lexemes.sort()).toEqual(
      ['14', '3', 'a', 'and', 'b', 'bin', 'com', 'example', 'list', 'org', 'see', 'string', 'usr'].sort(),
    )
  })

  it('indexes only the start of a page too long for a search index, and still stores the chapter', async () => {
    const reader = await newReader('huge-page')
    const bookId = await uploading(reader.id)
    const words = Array.from({ length: 90_000 }, (_, i) => `longword${i}`)
    expect(await store(reader.id, bookId, 0, [`<p>${words.join(' ')}</p>`])).toBe('ok')
    const [row] = await raw<{ body: string; first: boolean; last: boolean }[]>`
      select body, search @@ to_tsquery('simple', 'longword0') as first, search @@ to_tsquery('simple', 'longword89999') as last
      from user_book_pages where book_id = ${bookId}`
    expect(row).toEqual({ body: words.join(' '), first: true, last: false })
  })

  it('keeps a row for a page with no text, and deleting the book removes its rows', async () => {
    const reader = await newReader('blank-pages')
    const bookId = await uploading(reader.id)
    await store(reader.id, bookId, 0, ['<figure></figure>'])
    expect(await finishImport(db(), reader.id, bookId, null)).toBe('ok')
    expect((await pagesOf(bookId)).map((r) => [r.page, r.body, r.search])).toEqual([[1, '', '']])
    expect(await deleteBook(db(), reader.id, bookId)).toBe(true)
    expect(await rowCount()).toBe(0)
  })
})

describe('indexMissing', () => {
  it('indexes the chapters of ready books stored without rows, skipping uploads and audiobooks, once', async () => {
    const reader = await newReader('older-books')
    const bookId = await readyEbook(raw, reader.id, {
      chapters: ['One', 'Two'],
      pages: [['<p>Café crème.</p>', '<p>Page two.</p>'], ['<p>Later.</p>']],
    })
    const articleId = await readyEbook(raw, reader.id, { articleUrl: 'https://example.com/a', title: 'A post' })
    await readyEbook(raw, reader.id, { uploading: true, title: 'Still uploading' })
    await readyAudiobook(raw, reader.id)
    const emptyId = await readyEbook(raw, reader.id, { title: 'No pages', pages: [[]] })

    expect(await indexMissing(db())).toBe(3)
    expect((await pagesOf(bookId)).map((r) => [r.position, r.page, r.body])).toEqual([
      [0, 1, 'Café crème.'],
      [0, 2, 'Page two.'],
      [1, 1, 'Later.'],
    ])
    expect((await pagesOf(bookId))[0]?.search).toBe("'cafe':1 'creme':2")
    expect((await pagesOf(articleId)).map((r) => r.body)).toEqual(['Once.'])
    expect(await pagesOf(emptyId)).toEqual([])
    expect(await rowCount()).toBe(4)

    expect(await indexMissing(db())).toBe(0)
  })

  it('indexes the other chapters when one can’t be indexed, then fails naming how many couldn’t', async () => {
    const reader = await newReader('broken-chapter')
    const broken = await readyEbook(raw, reader.id, { title: 'Broken' })
    await raw`update user_book_chapters set pages = '[42]' where book_id = ${broken}`
    const fine = await readyEbook(raw, reader.id, { title: 'Fine' })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(indexMissing(db())).rejects.toThrow('could not index 1 of 2 chapters')
    expect(logged).toHaveBeenCalled()
    expect((await pagesOf(fine)).map((r) => r.body)).toEqual(['Once.'])
    expect(await pagesOf(broken)).toEqual([])
  })

  it('indexes at most `limit` chapters a run', async () => {
    const reader = await newReader('many-chapters')
    await readyEbook(raw, reader.id, { chapters: ['One', 'Two', 'Three'] })
    expect(await indexMissing(db(), 2)).toBe(2)
    expect(await indexMissing(db(), 2)).toBe(1)
    expect(await indexMissing(db(), 2)).toBe(0)
  })
})
