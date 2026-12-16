import { describe, expect, it } from 'vitest'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NOTE_CREATE, NOTES_PAGE_COLOR, noteChange, noteDeletePath, notePagePath } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'
import { MAX_PAGES_PER_NOTE } from '~/shared/notes/limits'

const ID = '6f1c0000-0000-4000-8000-000000000000'
const P1 = '6f1c0000-0000-4000-8000-000000000001'
const P2 = '6f1c0000-0000-4000-8000-000000000002'
/** `count` distinct page ids. */
const pageIds = (count: number) =>
  Array.from({ length: count }, (_, i) => `6f1c0000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`)
const PAGE: NotePage = { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [1, 2, 3] }] }

describe('the notes endpoints', () => {
  it('name the route each one is served at, with the note id escaped', () => {
    expect(NOTE_CREATE.path).toBe('/account/notes')
    expect(noteChange(ID).path).toBe(`/account/notes/${ID}`)
    expect(notePagePath(ID)).toBe(`/account/notes/${ID}/page`)
    expect(noteDeletePath(ID)).toBe(`/account/notes/${ID}/delete`)
    expect(NOTES_PAGE_COLOR.path).toBe('/account/notes/page-color')
    expect(noteChange('a/b').path).toBe('/account/notes/a%2Fb')
  })

  it('read a new note: its pages with the ids the client chose, a title or none, and its own id or none', () => {
    const pages = [{ id: P1, page: PAGE }]
    expect(NOTE_CREATE.parse({ pages })).toEqual({ id: null, title: null, pages })
    expect(NOTE_CREATE.parse({ pages, title: '  Ideas ' })).toEqual({ id: null, title: 'Ideas', pages })
    expect(NOTE_CREATE.parse({ pages, title: null })).toEqual({ id: null, title: null, pages })
    expect(NOTE_CREATE.parse({ id: ID, pages })).toEqual({ id: ID, title: null, pages })
    const two = [
      { id: P2, page: { version: 1, strokes: [] } },
      { id: P1, page: PAGE },
    ]
    expect(NOTE_CREATE.parse({ pages: two })).toEqual({ id: null, title: null, pages: two })
    const fifty = pageIds(MAX_PAGES_PER_NOTE).map((id) => ({ id, page: PAGE }))
    expect(NOTE_CREATE.parse({ pages: fifty })?.pages).toHaveLength(MAX_PAGES_PER_NOTE)
    expect(NOTE_CREATE.parse({ id: 'not-a-uuid', pages })).toBeNull()
    expect(NOTE_CREATE.parse({ id: 7, pages })).toBeNull()
    expect(NOTE_CREATE.parse({ pages, title: 'x'.repeat(101) })).toBeNull()
    expect(NOTE_CREATE.parse({ title: 'No page' })).toBeNull()
    expect(NOTE_CREATE.parse({ pages, image: 'data:image/png;base64,' })).toBeNull()
    expect(NOTE_CREATE.parse('page')).toBeNull()
  })

  it('refuse a new note whose pages are none, over 50, repeated, wrongly named or not pages', () => {
    const page = (id: unknown, value: unknown = PAGE) => ({ id, page: value })
    expect(NOTE_CREATE.parse({ pages: [] })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: pageIds(MAX_PAGES_PER_NOTE + 1).map((id) => page(id)) })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: [page(P1), page(P1)] })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: [page('page-1')] })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: [page(P1, { version: 2, strokes: [] })] })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: [{ ...page(P1), title: 'Extra' }] })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: [PAGE] })).toBeNull()
    expect(NOTE_CREATE.parse({ pages: PAGE })).toBeNull()
    expect(NOTE_CREATE.parse({ page: PAGE })).toBeNull()
  })

  it('read a new note attached to a page, a printed page or a highlight', () => {
    const pages = [{ id: P1, page: PAGE }]
    const onPage = { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } }
    expect(NOTE_CREATE.parse({ pages, link: onPage })).toEqual({ id: null, title: null, pages, link: onPage })
    const printed = { book: 'confessions-of-al-ghazzali', position: { printedPage: 112 } }
    expect(NOTE_CREATE.parse({ pages, link: printed })?.link).toEqual(printed)
    const onHighlight = { book: privateBookSlug(P2), highlight: ID }
    expect(NOTE_CREATE.parse({ pages, link: onHighlight })?.link).toEqual(onHighlight)
    expect(NOTE_CREATE.parse({ pages })).not.toHaveProperty('link')
  })

  it('refuse a link that names no book, no page, a bad highlight, or both a page and a highlight', () => {
    const pages = [{ id: P1, page: PAGE }]
    const parse = (link: unknown) => NOTE_CREATE.parse({ pages, link })
    const position = { chapter: 'chapter-6', page: 2 }
    expect(parse({ position })).toBeNull()
    expect(parse({ book: 'Not A Slug', position })).toBeNull()
    expect(parse({ book: 'pride-and-prejudice' })).toBeNull()
    expect(parse({ book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 0 } })).toBeNull()
    expect(parse({ book: 'pride-and-prejudice', highlight: 'not-a-uuid' })).toBeNull()
    expect(parse({ book: 'pride-and-prejudice', position, highlight: ID })).toBeNull()
    expect(parse({ book: 'pride-and-prejudice', position, text: 'trust me' })).toBeNull()
    expect(parse(null)).toBeNull()
    expect(parse('pride-and-prejudice')).toBeNull()
  })

  it('read a link to a paragraph of a page, by where it starts and its opening words, and refuse a bad one', () => {
    const pages = [{ id: P1, page: PAGE }]
    const onPage = { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } }
    const from = { offset: 120, opening: 'It is a truth' }
    const parse = (value: unknown) => NOTE_CREATE.parse({ pages, link: { ...onPage, from: value } })
    expect(parse(from)?.link).toEqual({ ...onPage, from })
    expect(parse({ offset: 0, opening: 'x'.repeat(64) })?.link).toBeDefined()
    expect(parse({ ...from, offset: -1 })).toBeNull()
    expect(parse({ ...from, offset: 1.5 })).toBeNull()
    expect(parse({ ...from, offset: '120' })).toBeNull()
    expect(parse({ ...from, opening: '' })).toBeNull()
    expect(parse({ ...from, opening: 'x'.repeat(65) })).toBeNull()
    expect(parse({ ...from, opening: 7 })).toBeNull()
    expect(parse({ offset: 120 })).toBeNull()
    expect(parse({ ...from, text: 'trust me' })).toBeNull()
    expect(parse(null)).toBeNull()
    expect(NOTE_CREATE.parse({ pages, link: { book: 'pride-and-prejudice', highlight: ID, from } })).toBeNull()
  })

  it('read a detach, and a move to another page, paragraph or highlight', () => {
    const change = noteChange(ID)
    expect(change.parse({ link: null })).toEqual({ kind: 'unlink' })
    const onHighlight = { book: 'pride-and-prejudice', highlight: ID }
    expect(change.parse({ link: onHighlight })).toEqual({ kind: 'link', link: onHighlight })
    const onParagraph = {
      book: 'pride-and-prejudice',
      position: { chapter: 'chapter-6', page: 2 },
      from: { offset: 120, opening: 'It is a truth' },
    }
    expect(change.parse({ link: onParagraph })).toEqual({ kind: 'link', link: onParagraph })
    expect(change.parse({ link: { book: 'pride-and-prejudice' } })).toBeNull()
    expect(change.parse({ link: null, title: 'Both' })).toBeNull()
    expect(change.parse({ link: onHighlight, revision: 1 })).toBeNull()
  })

  it('read a change: one page by its id, the page list, or a title, each page change on its revision', () => {
    const change = noteChange(ID)
    expect(change.parse({ pageId: P1, page: PAGE, revision: 3 })).toEqual({
      kind: 'page',
      pageId: P1,
      page: PAGE,
      revision: 3,
    })
    expect(change.parse({ pages: [P2, P1], revision: 4 })).toEqual({ kind: 'pages', pages: [P2, P1], revision: 4 })
    expect(change.parse({ pages: pageIds(MAX_PAGES_PER_NOTE), revision: 1 })).toMatchObject({ kind: 'pages' })
    expect(change.parse({ title: 'Renamed' })).toEqual({ kind: 'title', title: 'Renamed' })
    expect(change.parse({ title: '' })).toEqual({ kind: 'title', title: null })
    expect(change.parse({ title: null })).toEqual({ kind: 'title', title: null })
  })

  it("read the release before's change, a page with no id, as a save of the note's first page", () => {
    expect(noteChange(ID).parse({ page: PAGE, revision: 3 })).toEqual({ kind: 'first-page', page: PAGE, revision: 3 })
  })

  it('refuse a change that is none of these', () => {
    const change = noteChange(ID)
    expect(change.parse({ page: PAGE })).toBeNull()
    expect(change.parse({ page: PAGE, revision: 0 })).toBeNull()
    expect(change.parse({ page: PAGE, revision: 1.5 })).toBeNull()
    expect(change.parse({ page: PAGE, revision: '2' })).toBeNull()
    expect(change.parse({ page: PAGE, revision: 2, title: 'Both' })).toBeNull()
    expect(change.parse({ pageId: 'page-1', page: PAGE, revision: 2 })).toBeNull()
    expect(change.parse({ pageId: P1, page: { version: 2, strokes: [] }, revision: 2 })).toBeNull()
    expect(change.parse({ pageId: P1, page: PAGE })).toBeNull()
    expect(change.parse({ pages: [], revision: 2 })).toBeNull()
    expect(change.parse({ pages: pageIds(MAX_PAGES_PER_NOTE + 1), revision: 2 })).toBeNull()
    expect(change.parse({ pages: [P1, P1], revision: 2 })).toBeNull()
    expect(change.parse({ pages: [P1, 'page-2'], revision: 2 })).toBeNull()
    expect(change.parse({ pages: [P1], revision: 0 })).toBeNull()
    expect(change.parse({ pages: P1, revision: 2 })).toBeNull()
    expect(change.parse({ pages: [P1], pageId: P1, page: PAGE, revision: 2 })).toBeNull()
    expect(change.parse({ title: 7 })).toBeNull()
    expect(change.parse(null)).toBeNull()
  })

  it('read a page colour: Auto, Light or Dark, and nothing else', () => {
    expect(NOTES_PAGE_COLOR.parse({ color: 'auto' })).toBe('auto')
    expect(NOTES_PAGE_COLOR.parse({ color: 'light' })).toBe('light')
    expect(NOTES_PAGE_COLOR.parse({ color: 'dark' })).toBe('dark')
    expect(NOTES_PAGE_COLOR.parse({ color: 'sepia' })).toBeNull()
    expect(NOTES_PAGE_COLOR.parse({ color: 'dark', extra: 1 })).toBeNull()
    expect(NOTES_PAGE_COLOR.parse({})).toBeNull()
  })
})
