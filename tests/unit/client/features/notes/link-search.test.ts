import { describe, expect, it } from 'vitest'
import { linkOfSearch, newNoteSearch, parseNewNoteSearch } from '~/client/features/notes/link-search'

const HIGHLIGHT = '6f1c0000-0000-4000-8000-000000000001'

describe('the new note page’s search params', () => {
  it('read a book with a chapter page, a printed page or a highlight', () => {
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', chapter: 'chapter-6', page: 2 })).toEqual({
      book: 'pride-and-prejudice',
      chapter: 'chapter-6',
      page: 2,
    })
    expect(parseNewNoteSearch({ book: 'confessions-of-al-ghazzali', printedPage: 112 })).toEqual({
      book: 'confessions-of-al-ghazzali',
      printedPage: 112,
    })
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', highlight: HIGHLIGHT })).toEqual({
      book: 'pride-and-prejudice',
      highlight: HIGHLIGHT,
    })
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', chapter: 'chapter-6', page: '2' })).toMatchObject({
      page: 2,
    })
  })

  it('drop what doesn’t parse: a bad book drops everything, and a bad place leaves no link', () => {
    expect(parseNewNoteSearch({})).toEqual({})
    expect(parseNewNoteSearch({ book: 'Not A Slug', chapter: 'chapter-6', page: 2 })).toEqual({})
    expect(parseNewNoteSearch({ chapter: 'chapter-6', page: 2 })).toEqual({})
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice' })).toEqual({})
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', chapter: 'chapter-6', page: 0 })).toEqual({})
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', chapter: 'Chapter 6', page: 2 })).toEqual({})
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', printedPage: 1.5 })).toEqual({})
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', highlight: 'not-a-uuid' })).toEqual({})
    expect(parseNewNoteSearch({ book: 'pride-and-prejudice', highlight: HIGHLIGHT, page: 'x' })).toEqual({
      book: 'pride-and-prejudice',
      highlight: HIGHLIGHT,
    })
  })

  it('make the link a create sends, or none', () => {
    expect(linkOfSearch({ book: 'pride-and-prejudice', chapter: 'chapter-6', page: 2 })).toEqual({
      book: 'pride-and-prejudice',
      position: { chapter: 'chapter-6', page: 2 },
    })
    expect(linkOfSearch({ book: 'confessions-of-al-ghazzali', printedPage: 112 })).toEqual({
      book: 'confessions-of-al-ghazzali',
      position: { printedPage: 112 },
    })
    expect(linkOfSearch({ book: 'pride-and-prejudice', highlight: HIGHLIGHT })).toEqual({
      book: 'pride-and-prejudice',
      highlight: HIGHLIGHT,
    })
    expect(linkOfSearch({})).toBeNull()
  })

  it('build the params for a new note on a page or a highlight, which read back as the same link', () => {
    const onPage = newNoteSearch('pride-and-prejudice', { chapter: 'chapter-6', page: 2 })
    expect(onPage).toEqual({ book: 'pride-and-prejudice', chapter: 'chapter-6', page: 2 })
    expect(newNoteSearch('confessions-of-al-ghazzali', { printedPage: 112 })).toEqual({
      book: 'confessions-of-al-ghazzali',
      printedPage: 112,
    })
    const onHighlight = newNoteSearch('pride-and-prejudice', { highlight: HIGHLIGHT })
    expect(linkOfSearch(parseNewNoteSearch(onHighlight))).toEqual({ book: 'pride-and-prejudice', highlight: HIGHLIGHT })
  })
})
