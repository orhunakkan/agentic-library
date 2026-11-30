import { describe, expect, it } from 'vitest'
import { NOTE_CREATE, NOTES_PAGE_COLOR, noteChange, noteDeletePath, notePagePath } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'

const ID = '6f1c0000-0000-4000-8000-000000000000'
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

  it('read a new note: a page, a title or none, and the id the client chose for it or none', () => {
    expect(NOTE_CREATE.parse({ page: PAGE })).toEqual({ id: null, title: null, page: PAGE })
    expect(NOTE_CREATE.parse({ page: PAGE, title: '  Ideas ' })).toEqual({ id: null, title: 'Ideas', page: PAGE })
    expect(NOTE_CREATE.parse({ page: PAGE, title: null })).toEqual({ id: null, title: null, page: PAGE })
    expect(NOTE_CREATE.parse({ id: ID, page: PAGE })).toEqual({ id: ID, title: null, page: PAGE })
    expect(NOTE_CREATE.parse({ id: 'not-a-uuid', page: PAGE })).toBeNull()
    expect(NOTE_CREATE.parse({ id: 7, page: PAGE })).toBeNull()
    expect(NOTE_CREATE.parse({ page: PAGE, title: 'x'.repeat(101) })).toBeNull()
    expect(NOTE_CREATE.parse({ page: { version: 2, strokes: [] } })).toBeNull()
    expect(NOTE_CREATE.parse({ title: 'No page' })).toBeNull()
    expect(NOTE_CREATE.parse({ page: PAGE, image: 'data:image/png;base64,' })).toBeNull()
    expect(NOTE_CREATE.parse('page')).toBeNull()
  })

  it('read a change: a page with the revision it was based on, or a title', () => {
    const change = noteChange(ID)
    expect(change.parse({ page: PAGE, revision: 3 })).toEqual({ kind: 'page', page: PAGE, revision: 3 })
    expect(change.parse({ title: 'Renamed' })).toEqual({ kind: 'title', title: 'Renamed' })
    expect(change.parse({ title: '' })).toEqual({ kind: 'title', title: null })
    expect(change.parse({ title: null })).toEqual({ kind: 'title', title: null })
    expect(change.parse({ page: PAGE })).toBeNull()
    expect(change.parse({ page: PAGE, revision: 0 })).toBeNull()
    expect(change.parse({ page: PAGE, revision: 1.5 })).toBeNull()
    expect(change.parse({ page: PAGE, revision: '2' })).toBeNull()
    expect(change.parse({ page: PAGE, revision: 2, title: 'Both' })).toBeNull()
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
