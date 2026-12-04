import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { createHighlight } from '~/server/highlights/store'
import { getLink, listLinksForBook, type NewNoteLink, unlinkNote } from '~/server/notes/links'
import { createNote, deleteNote } from '~/server/notes/store'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { NotePage } from '~/shared/notes/format'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `linker-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const PRIDE: BookRef = refFor('pride-and-prejudice')

const blank: NotePage = { version: 1, strokes: [] }

const pageLink = (over: Partial<NewNoteLink> = {}): NewNoteLink => ({
  kind: 'page',
  highlightId: null,
  chapter: 'chapter-6',
  page: 2,
  start: 0,
  end: 12,
  exact: 'Opening text',
  prefix: '',
  suffix: ' goes on',
  ...over,
})

/** Makes a note, linked when `link` is given, and answers what the store answered. */
const make = (userId: number, link?: { book: BookRef; row: NewNoteLink }) =>
  createNote(db(), userId, {
    id: null,
    title: null,
    pages: [{ id: crypto.randomUUID(), page: blank }],
    ...(link ? { link } : {}),
  })

async function made(userId: number, link?: { book: BookRef; row: NewNoteLink }): Promise<string> {
  const result = await make(userId, link)
  if (typeof result === 'string' || 'linked' in result) throw new Error(JSON.stringify(result))
  return result.id
}

async function highlight(userId: number, book: BookRef = PRIDE): Promise<string> {
  const result = await createHighlight(db(), userId, book, {
    chapter: 'chapter-6',
    page: 2,
    start: 4,
    end: 20,
    exact: 'a passage marked',
    prefix: 'In ',
    suffix: ' here',
    color: 'yellow',
    note: null,
  })
  if (typeof result === 'string') throw new Error(result)
  return result.row.id
}

async function privateBook(userId: number): Promise<BookRef> {
  const start = await startImport(
    db(),
    userId,
    { title: 'Drafts', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Only', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return privateRef(start.id)
}

const passageLink = (highlightId: string): NewNoteLink =>
  pageLink({
    kind: 'passage',
    highlightId,
    start: 4,
    end: 20,
    exact: 'a passage marked',
    prefix: 'In ',
    suffix: ' here',
  })

describe('the note_links table', () => {
  it('belongs to exactly one book, and refuses out-of-range values', async () => {
    const user = await newUser()
    const noteId = await made(user.id)
    const book = await privateBook(user.id)
    const insert = (slug: string | null, bookId: string | null, kind = 'page', start = 0, end = 1) =>
      raw`insert into note_links (note_id, user_id, book_slug, user_book_id, kind, page, start_offset, end_offset, exact)
          values (${noteId}, ${user.id}, ${slug}, ${bookId}, ${kind}, 1, ${start}, ${end}, 'x')`
    await expect(insert(null, null)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', book.userBookId)).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, 'margin')).rejects.toThrow(/check/)
    await expect(insert('pride-and-prejudice', null, 'page', 5, 4)).rejects.toThrow(/check/)
    await insert(null, book.userBookId, 'page', 0, 0)
    await expect(insert('pride-and-prejudice', null)).rejects.toThrow(/note_links_pkey/)
  })
})

describe('linking a note', () => {
  it('stores a page link with the note, and reads it back by note and by book', async () => {
    const user = await newUser()
    const noteId = await made(user.id, { book: PRIDE, row: pageLink() })
    const link = await getLink(db(), user.id, noteId)
    expect(link).toEqual({ noteId, book: PRIDE, ...pageLink() })
    expect(await listLinksForBook(db(), user.id, PRIDE)).toEqual([link])
    expect(await listLinksForBook(db(), user.id, refFor('fixture-code-book'))).toEqual([])
    expect(await getLink(db(), user.id, await made(user.id))).toBeNull()
  })

  it('stores a passage link to a highlight, one note per highlight, and many notes per page', async () => {
    const user = await newUser()
    const highlightId = await highlight(user.id)
    const first = await made(user.id, { book: PRIDE, row: passageLink(highlightId) })
    expect(await getLink(db(), user.id, first)).toMatchObject({
      kind: 'passage',
      highlightId,
      exact: 'a passage marked',
    })

    expect(await make(user.id, { book: PRIDE, row: passageLink(highlightId) })).toEqual({ linked: first })
    expect(await raw`select 1 from notes`).toHaveLength(1)

    await made(user.id, { book: PRIDE, row: pageLink() })
    await made(user.id, { book: PRIDE, row: pageLink() })
    expect(await listLinksForBook(db(), user.id, PRIDE)).toHaveLength(3)
  })

  it('stores nothing when the link fails', async () => {
    const user = await newUser()
    const result = make(user.id, { book: PRIDE, row: pageLink({ page: 0 }) })
    await expect(result).rejects.toThrow(/check/)
    expect(await raw`select 1 from notes`).toHaveLength(0)
    expect(await raw`select 1 from note_pages`).toHaveLength(0)
  })

  it('keeps each reader to their own links', async () => {
    const alice = await newUser()
    const bob = await newUser()
    const noteId = await made(alice.id, { book: PRIDE, row: pageLink() })
    expect(await getLink(db(), bob.id, noteId)).toBeNull()
    expect(await listLinksForBook(db(), bob.id, PRIDE)).toEqual([])
    expect(await unlinkNote(db(), bob.id, noteId)).toBe(false)
    expect(await getLink(db(), alice.id, noteId)).not.toBeNull()
    expect(await getLink(db(), alice.id, 'not-a-uuid')).toBeNull()
    expect(await unlinkNote(db(), alice.id, 'not-a-uuid')).toBe(false)
  })

  it('unlinks a note and keeps the note', async () => {
    const user = await newUser()
    const noteId = await made(user.id, { book: PRIDE, row: pageLink() })
    expect(await unlinkNote(db(), user.id, noteId)).toBe(true)
    expect(await getLink(db(), user.id, noteId)).toBeNull()
    expect(await unlinkNote(db(), user.id, noteId)).toBe(false)
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })
})

describe('what deleting does to a link', () => {
  it('deleting the note deletes its link', async () => {
    const user = await newUser()
    const noteId = await made(user.id, { book: PRIDE, row: pageLink() })
    expect(await deleteNote(db(), user.id, noteId)).toBe(true)
    expect(await raw`select 1 from note_links`).toHaveLength(0)
  })

  it('deleting the private book deletes the link and keeps the note, unattached', async () => {
    const user = await newUser()
    const book = await privateBook(user.id)
    const noteId = await made(user.id, { book, row: pageLink({ chapter: 'only', page: 1 }) })
    expect(await deleteBook(db(), user.id, book.userBookId ?? '')).toBe(true)
    expect(await getLink(db(), user.id, noteId)).toBeNull()
    expect(await raw`select 1 from notes where id = ${noteId}`).toHaveLength(1)
  })

  it('deleting the highlight keeps the link on its copied passage, with no highlight', async () => {
    const user = await newUser()
    const highlightId = await highlight(user.id)
    const noteId = await made(user.id, { book: PRIDE, row: passageLink(highlightId) })
    await raw`delete from highlights where id = ${highlightId}`
    expect(await getLink(db(), user.id, noteId)).toMatchObject({
      kind: 'passage',
      highlightId: null,
      exact: 'a passage marked',
    })
  })

  it('deleting the user deletes their links', async () => {
    const user = await newUser()
    await made(user.id, { book: PRIDE, row: pageLink() })
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from note_links`).toHaveLength(0)
  })
})
