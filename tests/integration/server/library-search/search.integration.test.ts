import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { indexMissing } from '~/server/library-search/index'
import { libraryHits, searchLibrary } from '~/server/library-search/search'
import { privateBookSlug } from '~/shared/content/book-slug'
import { chapterPageHref } from '~/shared/content/navigation'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

/** A reader with two books and an article, indexed: their ids, oldest first. */
async function library() {
  const reader = await newReader(db())
  const essays = await readyEbook(raw, reader.id, {
    title: 'Essays',
    author: 'Emerson',
    chapters: ['Self-Reliance', 'Nature'],
    pages: [
      ['<p>Trust thyself: self-reliance is the aversion of conformity.</p>', '<p>A café, and reliance again.</p>'],
      ['<p>Nature never wears a mean appearance. Reliable.</p>'],
    ],
  })
  const walden = await readyEbook(raw, reader.id, {
    title: 'Walden',
    author: 'Thoreau',
    pages: [['<p>I went to the woods; reliance on myself.</p>', '<p>Simplicity.</p>']],
  })
  const article = await readyEbook(raw, reader.id, {
    title: 'On reliance',
    author: 'A. Writer',
    articleUrl: 'https://example.com/reliance',
    pages: [['<p>Reliance, in brief.</p>']],
  })
  await raw`update user_books set ready_at = now() - interval '3 days' where id = ${essays}`
  await raw`update user_books set ready_at = now() - interval '2 days' where id = ${walden}`
  await raw`update user_books set ready_at = now() - interval '1 day' where id = ${article}`
  await indexMissing(db())
  return { reader, essays, walden, article }
}

const places = (passages: { bookTitle: string; chapterSlug: string; page: number }[]) =>
  passages.map((p) => `${p.bookTitle} ${p.chapterSlug} ${p.page}`)

describe('searchLibrary', () => {
  it('finds pages holding every word as a prefix, across books and articles, with their text and place', async () => {
    const { reader, essays } = await library()
    const passages = await searchLibrary(db(), reader.id, 'reli')
    expect(places(passages).sort()).toEqual(
      ['Essays one 1', 'Essays one 2', 'Essays two 1', 'On reliance one 1', 'Walden one 1'].sort(),
    )
    const first = passages.find((p) => p.bookId === essays && p.page === 2)
    expect(first).toEqual({
      bookId: essays,
      kind: 'book',
      bookTitle: 'Essays',
      author: 'Emerson',
      chapterTitle: 'Self-Reliance',
      chapterSlug: 'one',
      page: 2,
      href: chapterPageHref(privateBookSlug(essays), 'one', 2),
      body: 'A café, and reliance again.',
      rank: expect.any(Number),
    })
    expect(passages.find((p) => p.bookTitle === 'On reliance')?.kind).toBe('article')
    expect(places(await searchLibrary(db(), reader.id, 'cafe RELIANCE'))).toEqual(['Essays one 2'])
    expect(places(await searchLibrary(db(), reader.id, 'self-reliance'))).toEqual(['Essays one 1'])
  })

  it('orders by rank, then the most recently imported book, then reading order', async () => {
    const { reader } = await library()
    expect(places(await searchLibrary(db(), reader.id, 'reliance'))).toEqual([
      'On reliance one 1',
      'Walden one 1',
      'Essays one 1',
      'Essays one 2',
    ])
  })

  it('puts a page that matches better first, ahead of a more recently imported book', async () => {
    const reader = await newReader(db())
    await readyEbook(raw, reader.id, { title: 'Older', pages: [['<p>Reliance, and reliance again.</p>']] })
    await readyEbook(raw, reader.id, { title: 'Newer', pages: [['<p>Reliance once.</p>']] })
    await raw`update user_books set ready_at = now() - interval '1 day' where title = 'Older'`
    await indexMissing(db())
    expect(places(await searchLibrary(db(), reader.id, 'reliance'))).toEqual(['Older one 1', 'Newer one 1'])
  })

  it('finds hosts, addresses, numbers and words in angle brackets by their parts', async () => {
    const reader = await newReader(db())
    await readyEbook(raw, reader.id, {
      pages: [['<p>See example.com, write to a@b.org, take 3.14 and a List&lt;String&gt;.</p>']],
    })
    await indexMissing(db())
    for (const query of ['example.com', 'a@b.org', 'b.org', '3.14', 'List<String>', 'string'])
      expect(places(await searchLibrary(db(), reader.id, query)), query).toEqual(['Read one 1'])
  })

  it('never finds another reader’s book, an uploading book or an audiobook', async () => {
    await library()
    const other = await newReader(db())
    await readyEbook(raw, other.id, { title: 'Uploading', uploading: true, pages: [['<p>Reliance.</p>']] })
    const audiobook = await readyAudiobook(raw, other.id)
    await raw`
      insert into user_book_chapters (book_id, position, slug, title, pages)
      values (${audiobook}, 0, 'heard', 'Heard', ${raw.json(['<p>Reliance.</p>'])})`
    await raw`
      insert into user_book_pages (book_id, position, page, body, search)
      select id, 0, 1, 'Reliance.', to_tsvector('simple', 'reliance') from user_books where user_id = ${other.id}`
    expect(await searchLibrary(db(), other.id, 'reliance')).toEqual([])
  })

  it('keeps the best perBook pages a book, and at most limit pages', async () => {
    const { reader } = await library()
    const onePerBook = await searchLibrary(db(), reader.id, 'reli', { perBook: 1 })
    expect(onePerBook.map((p) => p.bookTitle).sort()).toEqual(['Essays', 'On reliance', 'Walden'])
    expect(await searchLibrary(db(), reader.id, 'reli', { limit: 2 })).toHaveLength(2)
    expect(await searchLibrary(db(), reader.id, 'reli', { limit: 500 })).toHaveLength(5)
    expect(await searchLibrary(db(), reader.id, 'reli', { limit: 0, perBook: 0 })).toHaveLength(1)
  })

  it('searches only the books asked for, and ignores ids that aren’t books', async () => {
    const { reader, walden, article } = await library()
    expect(places(await searchLibrary(db(), reader.id, 'reli', { books: [walden, article, 'not-a-uuid'] }))).toEqual([
      'On reliance one 1',
      'Walden one 1',
    ])
    expect(await searchLibrary(db(), reader.id, 'reli', { books: [] })).toEqual([])
  })

  it('finds pages holding any word with match any', async () => {
    const { reader } = await library()
    expect(places(await searchLibrary(db(), reader.id, 'woods simplicity', { match: 'any' })).sort()).toEqual([
      'Walden one 1',
      'Walden one 2',
    ])
    expect(await searchLibrary(db(), reader.id, 'woods simplicity')).toEqual([])
  })

  it('answers nothing for symbols only or one letter', async () => {
    const { reader } = await library()
    expect(await searchLibrary(db(), reader.id, '?!& |')).toEqual([])
    expect(await searchLibrary(db(), reader.id, 'r')).toEqual([])
  })
})

describe('libraryHits', () => {
  it('answers each page’s place and a marked snippet, without its text', async () => {
    const { reader, essays } = await library()
    expect(await libraryHits(db(), reader.id, 'cafe')).toEqual([
      {
        href: chapterPageHref(privateBookSlug(essays), 'one', 2),
        kind: 'book',
        bookTitle: 'Essays',
        chapterTitle: 'Self-Reliance',
        page: 2,
        snippet: [
          { text: 'A ', hit: false },
          { text: 'café', hit: true },
          { text: ', and reliance again.', hit: false },
        ],
      },
    ])
  })
})

describe('libraryHits, when the search takes too long', () => {
  it('answers nothing instead of keeping the palette waiting', async () => {
    const { reader } = await library()
    const holder = await raw.reserve()
    try {
      await holder`begin`
      await holder`lock table user_book_pages in access exclusive mode`
      expect(await libraryHits(db(), reader.id, 'reliance', 100)).toEqual([])
    } finally {
      await holder`rollback`
      holder.release()
    }
    expect(await libraryHits(db(), reader.id, 'cafe')).toHaveLength(1)
  })
})
