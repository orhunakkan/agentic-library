import { describe, expect, it } from 'vitest'
import { splitNoteLinks } from '~/client/features/notes/note-links'
import type { NoteLinkView } from '~/shared/notes/contract'

const HERE = '/read/pride-and-prejudice/chapter-6/2'

const link = (noteId: string, pageHref: string | null): NoteLinkView => ({
  noteId,
  title: null,
  revision: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
  kind: 'page',
  highlightId: null,
  passage: 'Opening words',
  status: pageHref === null ? 'missing' : 'ok',
  strip: null,
  place:
    pageHref === null
      ? null
      : {
          chapterIndex: 0,
          chapterTitle: 'Chapter',
          chapter: 'chapter-6',
          page: 2,
          pageHref,
          label: 'Ch. 6 · p. 2',
          position: 0,
        },
})

describe('splitNoteLinks', () => {
  it('splits a book’s notes into this page’s, the rest of the book’s, and those found nowhere, each in order', () => {
    const before = link('a', '/read/pride-and-prejudice/chapter-1/1')
    const here = link('b', HERE)
    const alsoHere = link('c', HERE)
    const after = link('d', '/read/pride-and-prejudice/chapter-9/1')
    const lost = link('e', null)
    expect(splitNoteLinks([before, here, alsoHere, after, lost], HERE)).toEqual({
      here: [here, alsoHere],
      elsewhere: [before, after],
      missing: [lost],
    })
  })

  it('finds nothing on a page with no notes', () => {
    expect(splitNoteLinks([], HERE)).toEqual({ here: [], elsewhere: [], missing: [] })
    expect(splitNoteLinks([link('a', '/read/pride-and-prejudice/chapter-1/1')], HERE).here).toEqual([])
  })
})
