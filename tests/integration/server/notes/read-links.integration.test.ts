import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, vi } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import type { NewNoteLink } from '~/server/notes/links'
import { savePageText, storedPage } from '~/server/notes/page-texts'
import { bookNoteLinksState } from '~/server/notes/read-links'
import { createNote, getNote, saveNotePage, setNotesPageColor } from '~/server/notes/store'
import { openingAt, pageAnchor } from '~/shared/bookmarks/bookmarks'
import type { ChapterBook } from '~/shared/content/schema'
import { bookPages } from '~/shared/highlights/page-text'
import { brokenPool } from '../../../support/server/broken-db'
import { it } from '../../../support/server/db-test'
import { signedInReader } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const PRIDE: BookRef = refFor('pride-and-prejudice')

const pride = JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook
const pages = bookPages(pride)
const pageOf = (chapter: string, page: number) => {
  const found = pages.find((p) => p.chapterSlug === chapter && p.page === page)
  if (!found) throw new Error('fixture page missing')
  return found
}

const signedIn = () => signedInReader(db())

const read = (cookie: string | null, book = 'pride-and-prejudice') =>
  bookNoteLinksState(new Request(`${origin}/`, { headers: cookie ? { cookie } : {} }), book)

/** A link to the page's opening words, stored as if it were made on `stored`: a re-import may have moved them since. */
const onPage = (chapter: string, page: number, stored = { chapter, page }): NewNoteLink => ({
  kind: 'page',
  highlightId: null,
  stripHeight: null,
  ...stored,
  ...pageAnchor(pageOf(chapter, page).text),
})

async function linked(userId: number, row: NewNoteLink, title: string | null = null): Promise<string> {
  const made = await createNote(db(), userId, {
    id: null,
    title,
    pages: [{ id: crypto.randomUUID(), page: { version: 1, strokes: [] } }],
    link: { book: PRIDE, row },
  })
  if (typeof made === 'string' || 'linked' in made) throw new Error(JSON.stringify(made))
  return made.id
}

describe('the notes attached to a book', () => {
  it('lists them in reading order, each with its note, book, passage and place', async () => {
    const { user, cookie } = await signedIn()
    const later = await linked(user.id, onPage('chapter-6', 2), 'Later')
    const earlier = await linked(user.id, onPage('chapter-1', 1))
    const state = await read(cookie)
    if (state.state !== 'ready') throw new Error(state.state)
    expect(state.links.map((link) => link.noteId)).toEqual([earlier, later])
    expect(state.links[1]).toEqual({
      noteId: later,
      title: 'Later',
      revision: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      kind: 'page',
      highlightId: null,
      passage: pageAnchor(pageOf('chapter-6', 2).text).exact.replace(/\s+/g, ' ').trim(),
      status: 'ok',
      place: {
        chapterIndex: 5,
        chapterTitle: pageOf('chapter-6', 2).chapterTitle,
        chapter: 'chapter-6',
        page: 2,
        pageHref: '/read/pride-and-prejudice/chapter-6/2',
        label: 'Ch. 6 · p. 2',
        position: pages.indexOf(pageOf('chapter-6', 2)),
      },
      strip: null,
    })
  })

  it('finds a note whose page moved after a re-import where its words are now', async () => {
    const { user, cookie } = await signedIn()
    await linked(user.id, onPage('chapter-6', 2, { chapter: 'chapter-6', page: 1 }))
    const state = await read(cookie)
    expect(state).toMatchObject({
      state: 'ready',
      links: [{ status: 'moved', place: { pageHref: '/read/pride-and-prejudice/chapter-6/2' } }],
    })
  })

  it('answers where a note in the text is, its height, and its first page’s text while that is current', async () => {
    const { user, cookie } = await signedIn()
    const text = pageOf('chapter-6', 2).text
    /** The second paragraph, or whatever text starts a way into the page. */
    const anchor = openingAt(text, 400)
    if (!anchor) throw new Error('no text there')
    const row = { ...onPage('chapter-6', 2, { chapter: 'chapter-6', page: 1 }), ...anchor, stripHeight: 300 }
    const noteId = await linked(user.id, row)
    const strip = async () => {
      const state = await read(cookie)
      if (state.state !== 'ready') throw new Error(state.state)
      return state.links[0]?.strip
    }
    /** Stored on page 1 as if the book were imported again since: it is found where its words are now. */
    expect(await strip()).toEqual({ start: anchor.start, height: 300, text: null })

    const note = await getNote(db(), user.id, noteId)
    const pageId = note?.pages[0]?.id ?? ''
    const stored = await storedPage(db(), user.id, noteId, pageId)
    await savePageText(db(), user.id, noteId, pageId, {
      text: 'a remark',
      model: 'claude-haiku-5-5',
      pageMd5: stored?.md5 ?? '',
    })
    expect(await strip()).toEqual({ start: anchor.start, height: 300, text: 'a remark' })
    await saveNotePage(
      db(),
      user.id,
      noteId,
      pageId,
      { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'medium', points: [5, 1000, 50] }] },
      1,
    )
    expect(await strip()).toEqual({ start: anchor.start, height: 1067, text: null })
  })

  it('answers no strip for a note whose paragraph is gone, and the account’s page colour', async () => {
    const { user, cookie } = await signedIn()
    const gone = { ...onPage('chapter-6', 2), exact: 'Words in no book at all', start: 5, end: 28, stripHeight: 300 }
    await linked(user.id, gone)
    expect(await read(cookie)).toMatchObject({
      pageColor: 'auto',
      links: [{ status: 'missing', place: null, strip: null }],
    })
    await setNotesPageColor(db(), user.id, 'dark')
    expect(await read(cookie)).toMatchObject({ pageColor: 'dark' })
  })

  it('lists a note whose words are found nowhere last, as missing, and finds a highlight’s passage', async () => {
    const { user, cookie } = await signedIn()
    const lost = await linked(user.id, {
      kind: 'passage',
      highlightId: null,
      chapter: 'chapter-1',
      page: 1,
      start: 0,
      end: 23,
      exact: 'Words in no book at all',
      prefix: '',
      suffix: '',
      stripHeight: null,
    })
    const text = pageOf('chapter-3', 1).text
    const passage = await linked(user.id, {
      kind: 'passage',
      highlightId: null,
      chapter: 'chapter-3',
      page: 1,
      start: 10,
      end: 40,
      exact: text.slice(10, 40),
      prefix: text.slice(0, 10),
      suffix: text.slice(40, 50),
      stripHeight: null,
    })
    const state = await read(cookie)
    if (state.state !== 'ready') throw new Error(state.state)
    expect(state.links.map((link) => [link.noteId, link.status, link.place?.chapter ?? null])).toEqual([
      [passage, 'ok', 'chapter-3'],
      [lost, 'missing', null],
    ])
    expect(state.links[1]?.passage).toBe('Words in no book at all')
  })

  it('answers signed out, not found for a book the reader can’t open, and unavailable when the database fails', async () => {
    const alice = await signedIn()
    const bob = await signedIn()
    await linked(alice.user.id, onPage('chapter-6', 2))
    expect(await read(null)).toEqual({ state: 'signed_out' })
    expect(await read(alice.cookie, 'no-such-book')).toEqual({ state: 'not_found' })
    expect(await read(bob.cookie)).toEqual({ state: 'ready', links: [], pageColor: 'auto' })

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(await read(alice.cookie)).toEqual({ state: 'unavailable' })
      expect(String(errors.mock.calls[0]?.[0])).toMatch(/^\[book note links\] /)
    } finally {
      errors.mockRestore()
    }
  })
})
