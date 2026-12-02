import { describe, expect, it } from 'vitest'
import { encodeCursor } from '~/server/api/cursor'
import { getConfig } from '~/server/config'
import {
  bookInput,
  cardsInput,
  cardsQueryOf,
  highlightsInput,
  highlightsQueryOf,
  jsonResult,
  NO_BOOK,
  searchHitsOf,
  searchInput,
  toolError,
} from '~/server/mcp/tools'
import { privateBookSlug } from '~/shared/content/book-slug'

const ID = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
const cursor = encodeCursor({ at: '2026-12-02T09:30:00.5Z', id: ID })

describe('bookInput', () => {
  it('takes a catalogue slug or a private book id', () => {
    expect(bookInput.safeParse({ book: 'pride-and-prejudice' }).success).toBe(true)
    expect(bookInput.safeParse({ book: privateBookSlug(ID) }).success).toBe(true)
  })

  it('refuses a missing book, one that is no book id, and a field it doesn’t know', () => {
    expect(bookInput.safeParse({}).success).toBe(false)
    expect(bookInput.safeParse({ book: 'Pride and Prejudice' }).success).toBe(false)
    expect(bookInput.safeParse({ book: 'u-not-a-uuid' }).success).toBe(false)
    expect(bookInput.safeParse({ book: 7 }).success).toBe(false)
    expect(bookInput.safeParse({ book: 'pride-and-prejudice', page: 2 }).success).toBe(false)
  })
})

describe('searchInput', () => {
  it('takes a book and a query of 1 to 120 characters', () => {
    expect(searchInput.safeParse({ book: 'pride-and-prejudice', query: 'Netherfield' }).success).toBe(true)
    expect(searchInput.safeParse({ book: 'pride-and-prejudice', query: 'x'.repeat(120) }).success).toBe(true)
  })

  it('refuses an empty or blank query, one over 120 characters, and a missing book', () => {
    for (const bad of [
      { book: 'pride-and-prejudice', query: '' },
      { book: 'pride-and-prejudice', query: '   ' },
      { book: 'pride-and-prejudice', query: 'x'.repeat(121) },
      { query: 'Netherfield' },
      { book: 'pride-and-prejudice' },
    ])
      expect(searchInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('searchHitsOf', () => {
  it('joins each snippet’s parts into text and makes its link absolute', () => {
    expect(
      searchHitsOf([
        {
          href: '/read/pride-and-prejudice/chapter-1/2',
          chapterTitle: 'Chapter 1',
          page: 2,
          snippet: [
            { text: '… let at last, ', hit: false },
            { text: 'Netherfield', hit: true },
            { text: ' Park is let…', hit: false },
          ],
        },
      ]),
    ).toEqual({
      hits: [
        {
          chapterTitle: 'Chapter 1',
          page: 2,
          snippet: '… let at last, Netherfield Park is let…',
          url: `${getConfig().appOrigin}/read/pride-and-prejudice/chapter-1/2`,
        },
      ],
    })
  })
})

describe('highlightsInput', () => {
  it('takes nothing, or a book, an ISO time with its offset, a cursor and a limit of 1 to 200', () => {
    expect(highlightsInput.safeParse({}).success).toBe(true)
    expect(
      highlightsInput.safeParse({
        book: 'pride-and-prejudice',
        updatedAfter: '2026-12-01T08:00:00.250+01:00',
        cursor,
        limit: 200,
      }).success,
    ).toBe(true)
  })

  it('refuses a time with no offset or that names no real moment, a cursor it didn’t make, and a limit out of range', () => {
    for (const bad of [
      { updatedAfter: '2026-12-01T08:00:00' },
      { updatedAfter: '2026-02-30T08:00:00Z' },
      { updatedAfter: 'yesterday' },
      { cursor: 'abc' },
      { limit: 0 },
      { limit: 201 },
      { limit: 1.5 },
      { limit: '10' },
      { book: 'Not A Slug' },
      { due: true },
    ])
      expect(highlightsInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('cardsInput', () => {
  it('takes nothing, or a book, due, a cursor and a limit', () => {
    expect(cardsInput.safeParse({}).success).toBe(true)
    expect(cardsInput.safeParse({ book: 'pride-and-prejudice', due: true, cursor, limit: 1 }).success).toBe(true)
  })

  it('refuses due that isn’t a boolean, a bad cursor or limit, and a field it doesn’t know', () => {
    for (const bad of [{ due: 'true' }, { cursor: 'zzz' }, { limit: 500 }, { updatedAfter: '2026-12-01T08:00:00Z' }])
      expect(cardsInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('highlightsQueryOf', () => {
  it('reads a tool’s input as the public API reads the same query, with its defaults', () => {
    expect(highlightsQueryOf({})).toEqual({ book: null, updatedAfter: null, cursor: null, limit: 100 })
    expect(
      highlightsQueryOf({
        book: 'pride-and-prejudice',
        updatedAfter: '2026-12-01T08:00:00.250+01:00',
        cursor,
        limit: 5,
      }),
    ).toEqual({
      book: 'pride-and-prejudice',
      updatedAfter: '2026-12-01T07:00:00.250Z',
      cursor: { at: '2026-12-02T09:30:00.5Z', id: ID },
      limit: 5,
    })
  })
})

describe('cardsQueryOf', () => {
  it('reads a tool’s input as the public API reads the same query, with its defaults', () => {
    expect(cardsQueryOf({})).toEqual({ book: null, due: false, cursor: null, limit: 100 })
    expect(cardsQueryOf({ book: privateBookSlug(ID), due: true, limit: 3 })).toEqual({
      book: privateBookSlug(ID),
      due: true,
      cursor: null,
      limit: 3,
    })
  })
})

describe('the queries for input that skipped the schema', () => {
  it('throws rather than read a query the public API refuses', () => {
    expect(() => highlightsQueryOf({ limit: 0 })).toThrow('highlights input')
    expect(() => cardsQueryOf({ cursor: 'not a cursor' })).toThrow('cards input')
  })
})

describe('jsonResult', () => {
  it('answers the data as JSON text and as structured content', () => {
    const data = { items: [{ book: 'pride-and-prejudice', title: 'Pride and Prejudice' }], next: null }
    const result = jsonResult(data)
    expect(result.structuredContent).toEqual(data)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(data) }])
    expect(result.isError).toBeUndefined()
  })
})

describe('toolError', () => {
  it('answers plain text marked as an error, so the agent can read it and recover', () => {
    expect(toolError(NO_BOOK)).toEqual({
      content: [{ type: 'text', text: 'No book with that id in this library.' }],
      isError: true,
    })
  })
})
