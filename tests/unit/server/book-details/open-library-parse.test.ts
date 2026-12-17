import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fieldText, type OpenLibraryMatch, parseSearch, parseWork } from '~/server/book-details/open-library-parse'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../stubs/open-library/${name}.json`, import.meta.url), 'utf8'))

const BARE: Omit<OpenLibraryMatch, 'work' | 'title'> = {
  subtitle: null,
  author: null,
  otherAuthors: [],
  year: null,
  coverId: null,
  series: null,
  seriesNumber: null,
  edition: null,
}

/** The match read from a work with these fields. */
const matchOf = (fields: object) => parseSearch({ docs: [{ key: '/works/OL1W', title: 'A', ...fields }] })[0]

describe('parseSearch', () => {
  it('reads the saved title search into matches, in order', () => {
    const matches = parseSearch(fixture('search-title'))
    expect(matches).toHaveLength(5)
    expect(matches[0]).toEqual({
      ...BARE,
      work: 'OL66554W',
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      year: 1813,
      coverId: 14348537,
    })
    expect(matches[2]).toMatchObject({
      author: 'Seth Grahame-Smith',
      otherAuthors: ['Jane Austen', 'Katherine Kellgren'],
    })
  })

  it('reads the saved ISBN search', () => {
    expect(parseSearch(fixture('search-isbn'))).toEqual([
      {
        ...BARE,
        work: 'OL66554W',
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
        otherAuthors: ['Austen, Jane, 1775-1817'],
        year: 1813,
        coverId: 14348537,
        edition: {
          title: 'Pride and Prejudice',
          subtitle: null,
          publisher: 'Penguin Books',
          isbns: ['9780141439518'],
        },
      },
    ])
  })

  it('skips malformed entries and keeps at most five', () => {
    const good = { key: '/works/OL1W', title: 'A' }
    const docs = [
      null,
      { title: 'No key' },
      { key: '/books/OL1M', title: 'An edition' },
      { key: '/works/OL2W' },
      { key: '/works/OL3W', title: '  ' },
      { key: '/works/OL4W', title: 'Odd fields', author_name: 'not a list', first_publish_year: -3, cover_i: 1.5 },
      ...Array.from({ length: 6 }, () => good),
    ]
    const matches = parseSearch({ docs })
    expect(matches).toHaveLength(5)
    expect(matches[0]).toEqual({ ...BARE, work: 'OL4W', title: 'Odd fields' })
    expect(parseSearch(null)).toEqual([])
    expect(parseSearch({ docs: 'none' })).toEqual([])
  })
})

describe('a match’s series', () => {
  const seriesOf = (series_name: unknown, series_position?: unknown) => {
    const match = matchOf({ series_name, series_position })
    return [match?.series, match?.seriesNumber]
  }

  it('is its only series, with its only position when that is a number', () => {
    expect(seriesOf(['The  Expanse'], ['1'])).toEqual(['The Expanse', 1])
    expect(seriesOf(['The Expanse'], ['2.5'])).toEqual(['The Expanse', 2.5])
    expect(seriesOf(['The Expanse'])).toEqual(['The Expanse', null])
    expect(seriesOf(['The Expanse'], ['1-3'])).toEqual(['The Expanse', null])
    expect(seriesOf(['The Expanse'], ['1', '2'])).toEqual(['The Expanse', null])
  })

  it('is none when the work is in two, as neither is the book’s for sure', () => {
    expect(seriesOf(['Discworld', 'Discworld: Witches'], ['6', '2'])).toEqual([null, null])
  })
})

describe('fields of a kind the docs don’t show', () => {
  const FIELDS = [
    'subtitle',
    'author_name',
    'author_alternative_name',
    'first_publish_year',
    'cover_i',
    'series_name',
    'series_position',
    'editions',
  ]
  const ODD: unknown[] = [null, 7, 'text', [], [null], [7], [{}], {}, { docs: 'x' }, { docs: [null] }]

  it('are read as missing, and never throw', () => {
    for (const field of FIELDS)
      for (const value of ODD) {
        const match = matchOf({ [field]: value })
        expect(match, `${field}: ${JSON.stringify(value)}`).toMatchObject({ work: 'OL1W', title: 'A' })
        if (field !== 'subtitle' && field !== 'cover_i' && field !== 'first_publish_year')
          expect(match, `${field}: ${JSON.stringify(value)}`).toEqual({ ...BARE, work: 'OL1W', title: 'A' })
      }
  })

  it('are read as missing in an edition too', () => {
    for (const value of ODD.filter((odd) => odd !== 'text')) {
      const edition = { title: value, subtitle: value, publisher: value, isbn: value }
      expect(matchOf({ editions: { docs: [edition] } })?.edition, JSON.stringify(value)).toEqual({
        title: null,
        subtitle: null,
        publisher: null,
        isbns: [],
      })
    }
  })
})

describe('fieldText', () => {
  it('is one line without control characters or halves of a surrogate pair, which Postgres refuses', () => {
    expect(fieldText('The\u0000 Harbour\r\n Year\u202e', 300)).toBe('The Harbour Year')
    expect(fieldText('Half \ud83d', 300)).toBe('Half')
    expect(fieldText('\u0000 \u0007', 300)).toBeNull()
  })

  it('cuts by whole characters, never through one', () => {
    expect(fieldText('ab😀cd', 3)).toBe('ab😀')
    expect(fieldText('ab cd', 3)).toBe('ab')
  })
})

describe('a match’s year', () => {
  it('is null past 2100, the last year a book can be stored with', () => {
    const yearOf = (first_publish_year: number) =>
      parseSearch({ docs: [{ key: '/works/OL1W', title: 'A', first_publish_year }] })[0]?.year
    expect(yearOf(2100)).toBe(2100)
    expect(yearOf(2101)).toBeNull()
  })
})

describe('parseWork', () => {
  it('reads the saved work’s description as a string', () => {
    const { description } = parseWork(fixture('work-OL66554W'))
    expect(description).toMatch(/^Pride and Prejudice is an 1813 novel of manners/)
    expect(description).toContain('\n\nMr. Bennet')
  })

  it('reads a description given as { type, value }, cleaned', () => {
    expect(
      parseWork({ description: { type: '/type/text', value: 'See [the site](https://x.test).\r\n\r\nTwo.' } }),
    ).toEqual({
      description: 'See the site.\n\nTwo.',
    })
  })

  it('is null without one', () => {
    expect(parseWork({})).toEqual({ description: null })
    expect(parseWork({ description: 3 })).toEqual({ description: null })
    expect(parseWork('x')).toEqual({ description: null })
  })
})
