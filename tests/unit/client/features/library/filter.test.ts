import { describe, expect, it } from 'vitest'
import {
  countBooks,
  filterByStatus,
  filterShelves,
  libraryMarks,
  resolveFilter,
  shelfRowFor,
  smartShelfRow,
} from '~/client/features/library/filter'
import { privateBookSlug } from '~/shared/content/book-slug'
import { buildLibrary } from '~/shared/content/library'
import { myArticles, myShelf } from '~/shared/content/private-book'
import type { Catalog } from '~/shared/content/schema'
import type { ShelfView } from '~/shared/shelves/contract'
import { shelfFilter } from '~/shared/shelves/shelves'
import { fixtureCatalog } from '../../../../fixtures/catalog'

const { shelves } = buildLibrary(fixtureCatalog)
const slugs = (result: ReturnType<typeof filterShelves>) => result.flatMap((s) => s.books.map((b) => b.slug))

describe('filterShelves', () => {
  it('returns everything for an empty query and the "all" filter', () => {
    expect(countBooks(filterShelves(shelves, '', 'all'))).toBe(6)
  })

  it('matches book titles without diacritics', () => {
    expect(slugs(filterShelves(shelves, 'rumi', 'all'))).toEqual(['rumi'])
  })

  it('returns every book of a series whose title matches', () => {
    expect(slugs(filterShelves(shelves, 'emerson', 'all'))).toEqual(['essays', 'representative-men'])
  })

  it('filters by collection', () => {
    expect(slugs(filterShelves(shelves, '', 'inner-path'))).toEqual(['confessions', 'rumi'])
  })

  it('filters audio at book level, not series level', () => {
    expect(slugs(filterShelves(shelves, '', 'audio'))).toEqual(['essays', 'walden'])
  })

  it('combines query and filter with AND', () => {
    expect(slugs(filterShelves(shelves, 'men', 'audio'))).toEqual([])
    expect(slugs(filterShelves(shelves, 'essays', 'audio'))).toEqual(['essays'])
  })

  it('drops shelves left without books', () => {
    expect(filterShelves(shelves, 'walden', 'all').map((s) => s.slug)).toEqual(['walden'])
  })

  it('does not search descriptions', () => {
    expect(countBooks(filterShelves(shelves, 'woods', 'all'))).toBe(0)
  })
})

describe('filterShelves by author', () => {
  const AUTHORS: Record<string, string> = {
    walden: 'Henry David Thoreau',
    essays: 'Ralph Waldo Emerson',
    'representative-men': 'Ralph Waldo Emerson',
    confessions: 'Al-Ghazzali',
    rumi: 'Reynold A. Nicholson',
    meditations: 'Marc Aurèle',
  }
  const catalog: Catalog = {
    ...fixtureCatalog,
    books: fixtureCatalog.books.map((book) => ({ ...book, author: AUTHORS[book.slug] ?? book.author })),
  }
  const mine = myShelf([
    { id: '0b5e0000-0000-4000-8000-000000000001', title: 'Emma', author: 'Jane Austen', cover: null },
    { id: '0b5e0000-0000-4000-8000-000000000002', title: 'Persuasion', author: 'Jane Austen', cover: null },
    { id: '0b5e0000-0000-4000-8000-000000000003', title: 'Middlemarch', author: 'George Eliot', cover: null },
    {
      id: '0b5e0000-0000-4000-8000-000000000005',
      title: 'Leviathan Wakes',
      author: 'James S. A. Corey',
      cover: null,
      details: { series: 'The Éxpanse', seriesNumber: 1 },
    },
  ])
  const articles = myArticles([
    { id: '0b5e0000-0000-4000-8000-000000000004', title: 'On Reading', author: 'Ada Lovelace', cover: null },
  ])
  const all = [mine, articles, ...buildLibrary(catalog).shelves]

  it('finds a catalogue book by its author', () => {
    expect(slugs(filterShelves(all, 'thoreau', 'all'))).toEqual(['walden'])
  })

  it('finds every catalogue book by an author across a shelf', () => {
    expect(slugs(filterShelves(all, 'waldo', 'all'))).toEqual(['essays', 'representative-men'])
  })

  it('finds the reader’s own books and articles by their author', () => {
    expect(slugs(filterShelves(all, 'jane austen', 'all'))).toEqual([
      privateBookSlug('0b5e0000-0000-4000-8000-000000000001'),
      privateBookSlug('0b5e0000-0000-4000-8000-000000000002'),
    ])
    expect(slugs(filterShelves(all, 'lovelace', 'all'))).toEqual([
      privateBookSlug('0b5e0000-0000-4000-8000-000000000004'),
    ])
  })

  it('finds a book by its series’ name, accents aside', () => {
    expect(slugs(filterShelves(all, 'expanse', 'all'))).toEqual([
      privateBookSlug('0b5e0000-0000-4000-8000-000000000005'),
    ])
  })

  it('finds a book on a reader’s shelf by its series’ name', () => {
    const shelf: ShelfView = {
      id: '6f1c0000-0000-4000-8000-000000000000',
      name: 'To read',
      books: ['walden', privateBookSlug('0b5e0000-0000-4000-8000-000000000005')],
      rules: null,
    }
    expect(slugs(filterShelves(all, 'expanse', shelfFilter(shelf.id), [shelf]))).toEqual([
      privateBookSlug('0b5e0000-0000-4000-8000-000000000005'),
    ])
  })

  it('finds an author with an accent when the query has none', () => {
    expect(slugs(filterShelves(all, 'aurele', 'all'))).toEqual(['meditations'])
  })

  it('combines words from the title and the author', () => {
    expect(slugs(filterShelves(all, 'austen emma', 'all'))).toEqual([
      privateBookSlug('0b5e0000-0000-4000-8000-000000000001'),
    ])
  })

  it('finds a book on a reader’s shelf by its author', () => {
    const shelf: ShelfView = {
      id: '6f1c0000-0000-4000-8000-000000000000',
      name: 'To read',
      books: ['walden', privateBookSlug('0b5e0000-0000-4000-8000-000000000003'), 'essays'],
      rules: null,
    }
    expect(slugs(filterShelves(all, 'eliot', shelfFilter(shelf.id), [shelf]))).toEqual([
      privateBookSlug('0b5e0000-0000-4000-8000-000000000003'),
    ])
    expect(slugs(filterShelves(all, 'emerson', shelfFilter(shelf.id), [shelf]))).toEqual(['essays'])
  })
})

describe('a reader’s shelf', () => {
  const BOOK_ID = '0b5e0000-0000-4000-8000-000000000001'
  const mine = myShelf([{ id: BOOK_ID, title: 'My notes', author: 'Me', cover: null }])
  const all = [mine, ...shelves]
  const toRead: ShelfView = {
    id: '6f1c0000-0000-4000-8000-000000000000',
    name: 'To read',
    books: [privateBookSlug(BOOK_ID), 'rumi', 'gone-from-the-catalogue', 'essays'],
    rules: null,
  }
  const empty: ShelfView = { id: '6f1c0000-0000-4000-8000-000000000001', name: 'Empty', books: [], rules: null }
  const readerShelves = [toRead, empty]

  it('gives one row in the shelf’s order, finding a private book through My shelf and skipping unknown slugs', () => {
    const result = filterShelves(all, '', shelfFilter(toRead.id), readerShelves)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ slug: `shelf-${toRead.id}`, title: 'To read', hue: 'violet', hasAudio: true })
    expect(slugs(result)).toEqual([privateBookSlug(BOOK_ID), 'rumi', 'essays'])
  })

  it('keeps a book whose title or whose series’ title matches the query', () => {
    expect(slugs(filterShelves(all, 'rumi', shelfFilter(toRead.id), readerShelves))).toEqual(['rumi'])
    expect(slugs(filterShelves(all, 'emerson', shelfFilter(toRead.id), readerShelves))).toEqual(['essays'])
    expect(slugs(filterShelves(all, 'my shelf', shelfFilter(toRead.id), readerShelves))).toEqual([
      privateBookSlug(BOOK_ID),
    ])
  })

  it('shows an empty shelf’s row with no query, and no row once a query leaves it empty', () => {
    expect(filterShelves(all, '', shelfFilter(empty.id), readerShelves)).toMatchObject([{ title: 'Empty', books: [] }])
    expect(filterShelves(all, 'walden', shelfFilter(toRead.id), readerShelves)).toEqual([])
  })

  it('has no audio tag when none of its books has audio', () => {
    const row = shelfRowFor({ ...toRead, books: ['rumi'] }, all, '')
    expect(row.hasAudio).toBe(false)
  })
})

describe('a smart shelf', () => {
  const EMMA = privateBookSlug('0b5e0000-0000-4000-8000-000000000001')
  const ESSAY = privateBookSlug('0b5e0000-0000-4000-8000-000000000004')
  const mine = myShelf([
    { id: '0b5e0000-0000-4000-8000-000000000001', title: 'Emma', author: 'Jane Austen', cover: null },
  ])
  const articles = myArticles([
    { id: '0b5e0000-0000-4000-8000-000000000004', title: 'On Austen', author: 'Zoë Brontë', cover: null },
  ])
  const all = [mine, articles, ...shelves]
  const smart = (rules: ShelfView['rules']): ShelfView => ({
    id: '6f1c0000-0000-4000-8000-000000000009',
    name: 'Smart',
    books: [],
    rules,
  })
  const marks = libraryMarks(
    { [EMMA]: 'finished', walden: 'finished', essays: 'did_not_finish', rumi: 'reading' },
    { [EMMA]: 5, walden: 3, rumi: 4 },
    articles,
  )

  it('lists every book matching the rules once, My books first, then Articles, then the catalogue', () => {
    const row = smartShelfRow(smart({ statuses: ['finished', 'did_not_finish'] }), all, '', marks)
    expect(row).toMatchObject({ slug: 'shelf-6f1c0000-0000-4000-8000-000000000009', title: 'Smart', hue: 'violet' })
    expect(row.books.map((b) => b.slug)).toEqual([EMMA, 'essays', 'walden'])
    expect(row.hasAudio).toBe(true)
    const twice = smartShelfRow(smart({ statuses: ['finished'] }), [mine, ...all], '', marks)
    expect(twice.books.map((b) => b.slug)).toEqual([EMMA, 'walden'])
  })

  it('matches each rule: no status, kind, author, rating and audiobook', () => {
    const books = (rules: ShelfView['rules']) => smartShelfRow(smart(rules), all, '', marks).books.map((b) => b.slug)
    expect(books({ statuses: ['none'] })).toEqual([ESSAY, 'confessions', 'representative-men', 'meditations'])
    expect(books({ kind: 'article' })).toEqual([ESSAY])
    expect(books({ kind: 'book', rating: 'unrated' })).toEqual([
      'confessions',
      'essays',
      'representative-men',
      'meditations',
    ])
    expect(books({ author: 'zoe' })).toEqual([ESSAY])
    expect(books({ rating: 4 })).toEqual([EMMA, 'rumi'])
    expect(books({ audio: true })).toEqual(['essays', 'walden'])
  })

  it('narrows the rules’ books by the search, by title, author or series', () => {
    const rules = { statuses: ['finished' as const, 'did_not_finish' as const] }
    expect(smartShelfRow(smart(rules), all, 'austen', marks).books.map((b) => b.slug)).toEqual([EMMA])
    expect(smartShelfRow(smart(rules), all, 'emerson', marks).books.map((b) => b.slug)).toEqual(['essays'])
  })

  it('lists nothing for rules that can no longer be read', () => {
    expect(smartShelfRow(smart({}), all, '', marks).books).toEqual([])
  })

  it('is what filterShelves shows for a pressed smart shelf, and no row once a search leaves it empty', () => {
    const done = smart({ statuses: ['finished'] })
    const filter = shelfFilter(done.id)
    expect(slugs(filterShelves(all, '', filter, [done], marks))).toEqual([EMMA, 'walden'])
    expect(filterShelves(all, 'rumi', filter, [done], marks)).toEqual([])
    expect(filterShelves(all, '', filter, [smart({ kind: 'article', author: 'nobody' })], marks)).toMatchObject([
      { title: 'Smart', books: [] },
    ])
  })

  it('reads no marks for a reader with no statuses, ratings or articles', () => {
    const none = libraryMarks({}, {}, null)
    expect([none.status('walden'), none.stars('walden'), none.isArticle(ESSAY)]).toEqual([null, null, false])
    const audiobooks = smart({ audio: true })
    expect(slugs(filterShelves(all, '', shelfFilter(audiobooks.id), [audiobooks]))).toEqual(['essays', 'walden'])
  })
})

describe('resolveFilter', () => {
  const shelf: ShelfView = { id: '6f1c0000-0000-4000-8000-000000000000', name: 'To read', books: [], rules: null }

  it('keeps a shelf filter that names one of the reader’s shelves, and reads any other shelf- value as all', () => {
    expect(resolveFilter(shelfFilter(shelf.id), [shelf])).toBe(shelfFilter(shelf.id))
    expect(resolveFilter(shelfFilter(shelf.id), [])).toBe('all')
    expect(resolveFilter('shelf-6f1c0000-0000-4000-8000-00000000ffff', [shelf])).toBe('all')
    expect(resolveFilter('shelf-nonsense', [shelf])).toBe('all')
  })

  it('leaves the other filters alone', () => {
    for (const filter of ['all', 'audio', 'inner-path', 'unknown-collection']) {
      expect(resolveFilter(filter, [shelf])).toBe(filter)
    }
  })
})

describe('filterByStatus', () => {
  const statuses = { walden: 'reading', essays: 'finished', rumi: 'finished', confessions: 'to_read' } as const

  it('keeps only the books with the chosen status, and drops shelves left empty', () => {
    expect(slugs(filterByStatus(shelves, 'finished', statuses))).toEqual(['rumi', 'essays'])
    expect(filterByStatus(shelves, 'finished', statuses).map((s) => s.slug)).toEqual(['inner-path', 'emerson'])
    expect(slugs(filterByStatus(shelves, 'reading', statuses))).toEqual(['walden'])
    expect(slugs(filterByStatus(shelves, 'to_read', statuses))).toEqual(['confessions'])
    expect(slugs(filterByStatus(shelves, 'did_not_finish', statuses))).toEqual([])
  })

  it('keeps the books with no status for none', () => {
    expect(slugs(filterByStatus(shelves, 'none', statuses))).toEqual(['representative-men', 'meditations'])
    expect(countBooks(filterByStatus(shelves, 'none', {}))).toBe(6)
  })

  it('applies after the search and filter, so both narrow the books', () => {
    expect(slugs(filterByStatus(filterShelves(shelves, 'emerson', 'all'), 'none', statuses))).toEqual([
      'representative-men',
    ])
  })
})
