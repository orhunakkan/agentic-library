import { defaultParseSearch } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import {
  ANY_STATUS_LABEL,
  bulkBackField,
  LIBRARY_STATUS_FILTERS,
  LIBRARY_STATUS_LABELS,
  libraryChips,
  librarySearch,
  libraryStats,
  privateShelfHref,
  seriesHref,
  withoutOutcome,
} from '~/client/features/library/library-view'
import { bulkBack } from '~/shared/library/bulk'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

import { QUERY_MAX } from '~/client/features/library/search-text'

describe('librarySearch', () => {
  it('keeps the search and the filter', () => {
    expect(librarySearch({ q: 'walden', filter: 'classics' })).toEqual({
      q: 'walden',
      filter: 'classics',
      sort: undefined,
      status: undefined,
    })
  })

  it('drops an empty search, the All filter, and values that aren’t text', () => {
    expect(librarySearch({ q: '', filter: 'all' })).toEqual({
      q: undefined,
      filter: undefined,
      sort: undefined,
      status: undefined,
    })
    expect(librarySearch({ q: 7, filter: ['audio'] })).toEqual({
      q: undefined,
      filter: undefined,
      sort: undefined,
      status: undefined,
    })
  })

  it('keeps a sort the menu offers, but not shelf order, which is the default', () => {
    expect(librarySearch({ sort: 'title' }).sort).toBe('title')
    expect(librarySearch({ sort: 'recent' }).sort).toBe('recent')
    expect(librarySearch({ sort: 'author' }).sort).toBe('author')
    expect(librarySearch({ sort: 'series' }).sort).toBe('series')
    expect(librarySearch({ sort: 'shelf' }).sort).toBeUndefined()
  })

  it('drops a sort the menu doesn’t offer', () => {
    expect(librarySearch({ sort: 'progress' }).sort).toBeUndefined()
    expect(librarySearch({ sort: ['title'] }).sort).toBeUndefined()
  })

  it('keeps a status the menu offers, none included, and drops any other', () => {
    for (const status of LIBRARY_STATUS_FILTERS) expect(librarySearch({ status }).status).toBe(status)
    for (const status of ['', 'any', 'Finished', ['finished'], 3])
      expect(librarySearch({ status }).status).toBeUndefined()
  })

  it('names each status in the menu', () => {
    expect(LIBRARY_STATUS_FILTERS.map((status) => english._(LIBRARY_STATUS_LABELS[status]))).toEqual([
      'To read',
      'Reading',
      'Finished',
      'Did not finish',
      'No status',
    ])
  })

  it('cuts a long search to the box’s limit', () => {
    expect(librarySearch({ q: 'a'.repeat(QUERY_MAX + 5) }).q).toBe('a'.repeat(QUERY_MAX))
  })
})

describe('librarySearch in select mode', () => {
  const SHELF = '6f1c0000-0000-4000-8000-000000000001'
  /** The search as the router reads it from an address, then as the page checks it. */
  const searchAt = (query: string) => librarySearch(defaultParseSearch(query))

  it('is on for select=1, as a number or text, and off for anything else', () => {
    expect(searchAt('?select=1').select).toBe(1)
    expect(librarySearch({ select: '1' }).select).toBe(1)
    for (const select of ['true', '0', '2', 'yes']) expect(searchAt(`?select=${select}`).select).toBeUndefined()
  })

  it('reads what a bulk action came to, as the server writes it', () => {
    expect(searchAt(`?select=1&done=shelve&count=4&skipped=2&shelf=${SHELF}`)).toEqual({
      select: 1,
      done: 'shelve',
      count: 4,
      skipped: 2,
      shelf: SHELF,
    })
    expect(searchAt('?done=status&count=1&skipped=0&set=none')).toEqual({
      done: 'status',
      count: 1,
      skipped: 0,
      set: 'none',
    })
    expect(searchAt('?done=remove&count=200&deleted=4&skipped=0&kept=3')).toMatchObject({
      count: 200,
      deleted: 4,
      kept: 3,
    })
    expect(librarySearch({ count: '7' }).count).toBe(7)
  })

  it('reads why one was refused, and when downloads start again', () => {
    for (const error of ['invalid', 'limit', 'missing', 'no-epubs', 'too-many', 'rate', 'unavailable'])
      expect(searchAt(`?error=${error}`).error).toBe(error)
    expect(searchAt('?error=rate&retry=2026-12-15T10%3A05%3A00.000Z')).toEqual({
      error: 'rate',
      retry: '2026-12-15T10:05:00.000Z',
    })
  })

  it('drops values no bulk action gives', () => {
    const made = librarySearch({
      select: true,
      done: 'burn',
      error: 'oops',
      count: 201,
      skipped: -1,
      deleted: 999,
      kept: 1.5,
      shelf: 'poetry',
      set: 'abandoned',
      retry: 'soon',
    })
    expect(Object.values(made).filter((value) => value !== undefined)).toEqual([])
    expect(librarySearch({ count: '', skipped: '1e1', kept: [2], retry: '1', set: null })).toEqual({})
  })
})

describe('withoutOutcome', () => {
  it('takes off what a bulk action came to, and keeps the search and select mode', () => {
    const search = { q: 'sea', select: 1, done: 'shelve', count: 1, skipped: 0, kept: 0, deleted: 0 } as const
    expect(withoutOutcome({ ...search, shelf: 'x', set: 'none', error: 'rate', retry: 'x' })).toEqual({
      q: 'sea',
      select: 1,
    })
  })
})

describe('bulkBackField', () => {
  it('writes the search, filter, sort and status as the address has them, and nothing else', () => {
    const field = bulkBackField({ q: '1984', filter: 'audio', sort: 'title', status: 'none', select: 1, count: 3 })
    expect(field).toBe('?q=%221984%22&filter=audio&sort=title&status=none')
    expect(bulkBack(field)).toEqual({ q: '1984', filter: 'audio', sort: 'title', status: 'none' })
  })

  it('is empty when there is no search', () => {
    expect(bulkBackField({ select: 1 })).toBe('')
  })
})

/** The chips as the page names them, in English. */
const chips = (made: ReturnType<typeof libraryChips>) =>
  made.map(({ value, label }) => ({ value, label: typeof label === 'string' ? label : english._(label) }))

describe('libraryChips', () => {
  const collections = [
    { slug: 'classics', title: 'Classics' },
    { slug: 'inner-path', title: 'The Inner Path' },
  ]

  it('starts with All, then each collection', () => {
    expect(chips(libraryChips({ collections, myArticles: null, audiobooks: 0 }))).toEqual([
      { value: 'all', label: 'All' },
      { value: 'classics', label: 'Classics' },
      { value: 'inner-path', label: 'The Inner Path' },
    ])
  })

  it('adds the reader’s Articles, then audiobooks when the library has any', () => {
    const made = libraryChips({ collections: [], myArticles: { slug: 'articles', title: 'Articles' }, audiobooks: 2 })
    expect(chips(made)).toEqual([
      { value: 'all', label: 'All' },
      { value: 'articles', label: 'Articles' },
      { value: 'audio', label: 'Has audiobook' },
    ])
  })
})

describe('libraryStats', () => {
  it('counts books and series, and audiobooks only when there are some', () => {
    const stats = (made: ReturnType<typeof libraryStats>) =>
      made.map(({ key, label, value }) => ({ key, label: english._(label), value }))
    expect(stats(libraryStats({ books: 12, series: 4, audiobooks: 0 }))).toEqual([
      { key: 'books', label: 'Books', value: 12 },
      { key: 'series', label: 'Series', value: 4 },
    ])
    expect(stats(libraryStats({ books: 12, series: 4, audiobooks: 3 }))).toEqual([
      { key: 'books', label: 'Books', value: 12 },
      { key: 'series', label: 'Series', value: 4 },
      { key: 'audiobooks', label: 'Audiobooks', value: 3 },
    ])
  })
})

describe('privateShelfHref', () => {
  const own = { myShelf: { slug: 'my-shelf' }, myArticles: { slug: 'articles' } }

  it('links My shelf to My books and Articles to the articles page', () => {
    expect(privateShelfHref('my-shelf', own)).toBe('/account/books')
    expect(privateShelfHref('articles', own)).toBe('/account/articles')
  })

  it('leaves every other shelf, and a signed-out reader’s, to the library’s own links', () => {
    expect(privateShelfHref('walden', own)).toBeUndefined()
    expect(privateShelfHref('my-shelf', { myShelf: null, myArticles: null })).toBeUndefined()
  })
})

describe('seriesHref', () => {
  const searchOf = (href: string) => librarySearch(defaultParseSearch(href.slice(href.indexOf('?'))))

  it('opens the library searched for the series and sorted by it', () => {
    const href = seriesHref('The Expanse')
    expect(href.startsWith('/library?')).toBe(true)
    expect(searchOf(href)).toEqual({ q: 'The Expanse', sort: 'series' })
  })

  it('keeps a name the address would otherwise read as a number or JSON as text', () => {
    for (const name of ['1984', 'true', 'null', '"Quoted"', 'Tom & Jerry #1'])
      expect(searchOf(seriesHref(name)).q, name).toBe(name)
  })
})

describe('the library’s own words in the pseudo-locale', () => {
  it('leaves no English in the status menu, the chips or the counts', () => {
    const texts = [
      ANY_STATUS_LABEL,
      ...LIBRARY_STATUS_FILTERS.map((status) => LIBRARY_STATUS_LABELS[status]),
      ...libraryChips({ collections: [], myArticles: { slug: 'articles', title: 'Articles' }, audiobooks: 1 }).map(
        (chip) => chip.label,
      ),
      ...libraryStats({ books: 1, series: 1, audiobooks: 1 }).map((stat) => stat.label),
    ].map((label) => (typeof label === 'string' ? label : pseudo._(label)))
    expect(untranslatedWords(texts)).toEqual([])
  })
})
