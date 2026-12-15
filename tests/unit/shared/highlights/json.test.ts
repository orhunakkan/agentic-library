import { describe, expect, it } from 'vitest'
import type { HighlightView } from '~/shared/highlights/group.ts'
import { highlightFields, toJson } from '~/shared/highlights/json.ts'
import type { ExportAllBook } from '~/shared/highlights/markdown.ts'

const origin = 'https://agenticlibrary.app'
const now = new Date('2026-11-04T23:30:00.000Z')

const highlight = (over: Partial<HighlightView> = {}): HighlightView => ({
  id: 'h1',
  color: 'blue',
  style: 'fill',
  note: 'A note.',
  tags: ['quotes'],
  text: 'A passage.',
  status: 'ok',
  place: {
    chapterIndex: 2,
    chapterTitle: 'Chapter 3',
    chapter: 'chapter-3',
    page: 2,
    pageHref: '/read/pride-and-prejudice/chapter-3/2',
    href: '/read/pride-and-prejudice/chapter-3/2#highlight-h1',
    label: 'Ch. 3 · p. 2',
    position: 4,
    start: 0,
    end: 10,
  },
  createdAt: '2026-11-04T10:00:00.000Z',
  updatedAt: '2026-11-04T11:00:00.000Z',
  ...over,
})

const pride: ExportAllBook = {
  slug: 'pride-and-prejudice',
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  removed: false,
  highlights: [highlight()],
}

const gone: ExportAllBook = {
  slug: 'gone',
  title: 'A book no longer in the library',
  author: '',
  removed: true,
  highlights: [highlight({ id: 'm', status: 'missing', place: null })],
}

describe('highlightFields', () => {
  it('names a highlight as the API does, with absolute links, and nulls where the passage is gone', () => {
    expect(highlightFields(highlight({ style: 'underline' }), origin)).toEqual({
      id: 'h1',
      text: 'A passage.',
      note: 'A note.',
      tags: ['quotes'],
      color: 'blue',
      style: 'underline',
      chapterTitle: 'Chapter 3',
      label: 'Ch. 3 · p. 2',
      url: 'https://agenticlibrary.app/read/pride-and-prejudice/chapter-3/2#highlight-h1',
      createdAt: '2026-11-04T10:00:00.000Z',
      updatedAt: '2026-11-04T11:00:00.000Z',
    })
    expect(highlightFields(highlight({ place: null }), origin)).toMatchObject({
      chapterTitle: null,
      label: null,
      url: null,
    })
  })
})

describe('toJson', () => {
  it('writes the documented shape, two-space indented, books in title order with removed books last', () => {
    const json = toJson([gone, pride], { origin, now })
    expect(json).toMatch(/^\{\n {2}"format": "folio-highlights",\n {2}"version": 1,\n/)
    expect(JSON.parse(json)).toEqual({
      format: 'folio-highlights',
      version: 1,
      exportedAt: '2026-11-04T23:30:00.000Z',
      citationStyle: null,
      books: [
        {
          book: 'pride-and-prejudice',
          title: 'Pride and Prejudice',
          author: 'Jane Austen',
          removed: false,
          highlights: [{ ...highlightFields(highlight(), origin), citation: null }],
        },
        {
          book: 'gone',
          title: 'A book no longer in the library',
          author: '',
          removed: true,
          highlights: [
            { ...highlightFields(highlight({ id: 'm', status: 'missing', place: null }), origin), citation: null },
          ],
        },
      ],
    })
  })

  it('cites each highlight in the chosen style, and a removed book’s not at all', () => {
    expect(JSON.parse(toJson([pride, gone], { origin, now, cite: 'chicago' }))).toMatchObject({
      citationStyle: 'chicago',
      books: [
        { highlights: [{ citation: 'Jane Austen, Pride and Prejudice, chap. 3.' }] },
        { highlights: [{ citation: null }] },
      ],
    })
  })

  it('lists highlights in reading order', () => {
    const late = highlight({ id: 'late' })
    const early = highlight({ id: 'early' })
    if (early.place) early.place = { ...early.place, position: 1 }
    expect(JSON.parse(toJson([{ ...pride, highlights: [late, early] }], { origin, now }))).toMatchObject({
      books: [{ highlights: [{ id: 'early' }, { id: 'late' }] }],
    })
  })
})
