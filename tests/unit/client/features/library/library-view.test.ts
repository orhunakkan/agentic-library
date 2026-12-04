import { defaultParseSearch } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import {
  LIBRARY_STATUS_FILTERS,
  LIBRARY_STATUS_LABELS,
  libraryChips,
  librarySearch,
  libraryStats,
  privateShelfHref,
  seriesHref,
} from '~/client/features/library/library-view'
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
    expect(LIBRARY_STATUS_FILTERS.map((status) => LIBRARY_STATUS_LABELS[status])).toEqual([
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

describe('libraryChips', () => {
  const collections = [
    { slug: 'classics', title: 'Classics' },
    { slug: 'inner-path', title: 'The Inner Path' },
  ]

  it('starts with All, then each collection', () => {
    expect(libraryChips({ collections, myArticles: null, audiobooks: 0 })).toEqual([
      { value: 'all', label: 'All' },
      { value: 'classics', label: 'Classics' },
      { value: 'inner-path', label: 'The Inner Path' },
    ])
  })

  it('adds the reader’s Articles, then audiobooks when the library has any', () => {
    const chips = libraryChips({ collections: [], myArticles: { slug: 'articles', title: 'Articles' }, audiobooks: 2 })
    expect(chips).toEqual([
      { value: 'all', label: 'All' },
      { value: 'articles', label: 'Articles' },
      { value: 'audio', label: 'Has audiobook' },
    ])
  })
})

describe('libraryStats', () => {
  it('counts books and series, and audiobooks only when there are some', () => {
    expect(libraryStats({ books: 12, series: 4, audiobooks: 0 })).toEqual([
      { label: 'Books', value: 12 },
      { label: 'Series', value: 4 },
    ])
    expect(libraryStats({ books: 12, series: 4, audiobooks: 3 })).toEqual([
      { label: 'Books', value: 12 },
      { label: 'Series', value: 4 },
      { label: 'Audiobooks', value: 3 },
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
