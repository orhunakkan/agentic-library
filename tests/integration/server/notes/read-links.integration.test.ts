import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, vi } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import type { NewNoteLink } from '~/server/notes/links'
import { bookNoteLinksState } from '~/server/notes/read-links'
import { createNote } from '~/server/notes/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { pageAnchor } from '~/shared/bookmarks/bookmarks'
import type { ChapterBook } from '~/shared/content/schema'
import { bookPages } from '~/shared/highlights/page-text'
import { brokenPool } from '../../../support/server/broken-db'
import { it } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE: BookRef = refFor('pride-and-prejudice')

const pride = JSON.parse(readFileSync('tests/fixtures/content/books/pride-and-prejudice.json', 'utf8')) as ChapterBook
const pages = bookPages(pride)
const pageOf = (chapter: string, page: number) => {
  const found = pages.find((p) => p.chapterSlug === chapter && p.page === page)
  if (!found) throw new Error('fixture page missing')
  return found
}

let users = 0
async function signedIn() {
  const user = await testUser(db(), `lister-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const read = (cookie: string | null, book = 'pride-and-prejudice') =>
  bookNoteLinksState(new Request(`${origin}/`, { headers: cookie ? { cookie } : {} }), book)

/** A link to the page's opening words, stored as if it were made on `stored`: a re-import may have moved them since. */
const onPage = (chapter: string, page: number, stored = { chapter, page }): NewNoteLink => ({
  kind: 'page',
  highlightId: null,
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
    expect(await read(bob.cookie)).toEqual({ state: 'ready', links: [] })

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
