import { describe, expect, it } from 'vitest'
import {
  GUTENBERG_FILE,
  GUTENBERG_SEARCH,
  gutenbergFileName,
  parseGutenbergFile,
  parseGutenbergSearch,
} from '~/shared/gutenberg/contract'

describe('parseGutenbergSearch', () => {
  it('takes a query of 2 to 200 characters, trimmed, and page 1 when none is given', () => {
    expect(parseGutenbergSearch({ query: '  austen  ' })).toEqual({ query: 'austen', page: 1 })
    expect(parseGutenbergSearch({ query: 'ab', page: 20 })).toEqual({ query: 'ab', page: 20 })
    expect(parseGutenbergSearch({ query: 'x'.repeat(200), page: 1 })).toEqual({ query: 'x'.repeat(200), page: 1 })
  })

  it('refuses a short or long query, a page outside 1 to 20, and anything else', () => {
    for (const body of [
      { query: ' a ' },
      { query: 'x'.repeat(201) },
      { query: 'austen', page: 0 },
      { query: 'austen', page: 21 },
      { query: 'austen', page: 1.5 },
      { query: 'austen', page: '2' },
      { query: 42 },
      { query: 'austen', extra: true },
      {},
      null,
      'austen',
    ])
      expect(parseGutenbergSearch(body), JSON.stringify(body)).toBeNull()
  })
})

describe('parseGutenbergFile', () => {
  it('takes a whole book number from 1 to 999,999', () => {
    expect(parseGutenbergFile({ id: 1342 })).toEqual({ id: 1342 })
    expect(parseGutenbergFile({ id: 1 })).toEqual({ id: 1 })
    expect(parseGutenbergFile({ id: 999_999 })).toEqual({ id: 999_999 })
  })

  it('refuses any other number, a string, and extra fields', () => {
    for (const body of [{ id: 0 }, { id: 1_000_000 }, { id: 1.5 }, { id: '1342' }, { id: 1342, page: 1 }, {}, null])
      expect(parseGutenbergFile(body), JSON.stringify(body)).toBeNull()
  })
})

describe('the endpoints', () => {
  it('sit under the books page and name the file after the book', () => {
    expect([GUTENBERG_SEARCH.path, GUTENBERG_FILE.path]).toEqual([
      '/account/books/gutenberg/search',
      '/account/books/gutenberg/file',
    ])
    expect(gutenbergFileName(1342)).toBe('pg1342.epub')
  })
})
