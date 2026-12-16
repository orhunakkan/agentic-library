import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { createHighlight } from '~/server/highlights/store'
import { getLink, listLinksForBook, type NewNoteLink, unlinkNote } from '~/server/notes/links'
import { createNote, deleteNote, relinkNote } from '~/server/notes/store'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { NotePage } from '~/shared/notes/format'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { newReader } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newUser = () => newReader(db())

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
  stripHeight: null,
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
    style: 'fill',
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

  it('keeps a height for a note in the text, within a page and only for one attached to a page', async () => {
    const user = await newUser()
    const noteId = await made(user.id, { book: PRIDE, row: pageLink() })
    const setHeight = (height: number | null) =>
      raw`update note_links set strip_height = ${height} where note_id = ${noteId}`
    await setHeight(300)
    await setHeight(2970)
    await expect(setHeight(299)).rejects.toThrow(/check/)
    await expect(setHeight(2971)).rejects.toThrow(/check/)
    await expect(raw`update note_links set kind = 'passage' where note_id = ${noteId}`).rejects.toThrow(
      /note_links_strip_kind/,
    )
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

describe('moving a note’s link', () => {
  it('moves it to another page, another book or a highlight, keeping the note’s revision', async () => {
    const user = await newUser()
    const noteId = await made(user.id, { book: PRIDE, row: pageLink() })
    const there = pageLink({ chapter: 'chapter-7', page: 1 })
    expect(await relinkNote(db(), user.id, noteId, { book: PRIDE, row: there })).toEqual({ revision: 1 })
    expect(await getLink(db(), user.id, noteId)).toEqual({ noteId, book: PRIDE, ...there })

    const book = await privateBook(user.id)
    await relinkNote(db(), user.id, noteId, { book, row: pageLink({ chapter: 'only', page: 1 }) })
    expect(await listLinksForBook(db(), user.id, PRIDE)).toEqual([])
    expect(await getLink(db(), user.id, noteId)).toMatchObject({ book, chapter: 'only' })

    const highlightId = await highlight(user.id)
    const onHighlight = { book: PRIDE, row: passageLink(highlightId) }
    expect(await relinkNote(db(), user.id, noteId, onHighlight)).toEqual({ revision: 1 })
    expect(await relinkNote(db(), user.id, noteId, onHighlight)).toEqual({ revision: 1 })
    expect(await getLink(db(), user.id, noteId)).toMatchObject({ kind: 'passage', highlightId })
  })

  it('attaches a note that was not attached', async () => {
    const user = await newUser()
    const noteId = await made(user.id)
    expect(await relinkNote(db(), user.id, noteId, { book: PRIDE, row: pageLink() })).toEqual({ revision: 1 })
    expect(await getLink(db(), user.id, noteId)).toEqual({ noteId, book: PRIDE, ...pageLink() })
  })

  it('changes nothing when the highlight has another note, and names that note', async () => {
    const user = await newUser()
    const highlightId = await highlight(user.id)
    const holder = await made(user.id, { book: PRIDE, row: passageLink(highlightId) })
    const noteId = await made(user.id, { book: PRIDE, row: pageLink() })
    expect(await relinkNote(db(), user.id, noteId, { book: PRIDE, row: passageLink(highlightId) })).toEqual({
      linked: holder,
    })
    expect(await getLink(db(), user.id, noteId)).toEqual({ noteId, book: PRIDE, ...pageLink() })
    expect(await getLink(db(), user.id, holder)).toMatchObject({ highlightId })
  })

  it('refuses another reader’s note, and one that isn’t there', async () => {
    const [alice, bob] = [await newUser(), await newUser()]
    const noteId = await made(alice.id, { book: PRIDE, row: pageLink() })
    const there = { book: PRIDE, row: pageLink({ page: 1 }) }
    expect(await relinkNote(db(), bob.id, noteId, there)).toBe('missing')
    expect(await relinkNote(db(), alice.id, 'not-a-uuid', there)).toBe('missing')
    expect(await relinkNote(db(), alice.id, crypto.randomUUID(), there)).toBe('missing')
    expect(await getLink(db(), alice.id, noteId)).toEqual({ noteId, book: PRIDE, ...pageLink() })
  })

  it('lets two notes swap highlights at once without a deadlock', async () => {
    const user = await newUser()
    const [left, right] = [await highlight(user.id), await highlight(user.id)]
    const onLeft = await made(user.id, { book: PRIDE, row: passageLink(left) })
    const onRight = await made(user.id, { book: PRIDE, row: passageLink(right) })
    const answers = await Promise.all([
      relinkNote(db(), user.id, onLeft, { book: PRIDE, row: passageLink(right) }),
      relinkNote(db(), user.id, onRight, { book: PRIDE, row: passageLink(left) }),
    ])
    expect(answers.map((answer) => typeof answer === 'object' && 'linked' in answer)).toEqual([true, true])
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
    const noteId = await made(user.id)
    await relinkNote(db(), user.id, noteId, { book, row: pageLink({ chapter: 'only', page: 1, stripHeight: 300 }) })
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
