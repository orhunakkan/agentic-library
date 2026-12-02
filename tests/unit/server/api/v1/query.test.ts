import { describe, expect, it } from 'vitest'
import { encodeCursor } from '~/server/api/cursor'
import { parseCardsQuery, parseHighlightsQuery } from '~/server/api/v1/query'
import { privateBookSlug } from '~/shared/content/book-slug'

const ID = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
const params = (query: string) => new URLSearchParams(query)

describe('parseHighlightsQuery', () => {
  it('defaults to every book, no time, the first page and 100 a page', () => {
    expect(parseHighlightsQuery(params(''))).toEqual({ book: null, updatedAfter: null, cursor: null, limit: 100 })
  })

  it('takes a book slug, an ISO time, a cursor and a limit of 1 to 200', () => {
    const cursor = encodeCursor({ at: '2026-12-02T09:30:00.5Z', id: ID })
    expect(
      parseHighlightsQuery(
        params(`book=pride-and-prejudice&updatedAfter=2026-12-01T08:00:00.250%2B01:00&cursor=${cursor}&limit=200`),
      ),
    ).toEqual({
      book: 'pride-and-prejudice',
      updatedAfter: '2026-12-01T07:00:00.250Z',
      cursor: { at: '2026-12-02T09:30:00.5Z', id: ID },
      limit: 200,
    })
    expect(parseHighlightsQuery(params('limit=1'))?.limit).toBe(1)
    expect(parseHighlightsQuery(params(`book=${privateBookSlug(ID)}`))?.book).toBe(privateBookSlug(ID))
    expect(parseHighlightsQuery(params('updatedAfter=2026-12-01T08:00:00Z'))?.updatedAfter).toBe(
      '2026-12-01T08:00:00.000Z',
    )
  })

  it('refuses an unknown or repeated parameter and every bad value', () => {
    for (const query of [
      'due=true',
      'page=2',
      'limit=10&limit=20',
      'limit=0',
      'limit=201',
      'limit=1.5',
      'limit=-1',
      'limit=abc',
      'limit=',
      'limit=010',
      'book=Not a slug',
      'book=',
      'updatedAfter=yesterday',
      'updatedAfter=2026-12-01',
      'updatedAfter=2026-12-01T08:00:00',
      'updatedAfter=2026-02-30T08:00:00Z',
      'cursor=nonsense',
    ])
      expect(parseHighlightsQuery(params(query)), query).toBeNull()
  })
})

describe('parseCardsQuery', () => {
  it('defaults to every book and every card, 100 a page', () => {
    expect(parseCardsQuery(params(''))).toEqual({ book: null, due: false, cursor: null, limit: 100 })
  })

  it('takes due=true for due cards only, and due=false for all of them', () => {
    expect(parseCardsQuery(params('due=true'))?.due).toBe(true)
    expect(parseCardsQuery(params('due=false'))?.due).toBe(false)
    expect(parseCardsQuery(params('book=the-prophet&limit=5'))).toMatchObject({ book: 'the-prophet', limit: 5 })
  })

  it('refuses updatedAfter, a due that isn’t true or false, and a bad limit', () => {
    for (const query of ['updatedAfter=2026-12-01T08:00:00Z', 'due=yes', 'due=1', 'due=', 'limit=500'])
      expect(parseCardsQuery(params(query)), query).toBeNull()
  })
})
