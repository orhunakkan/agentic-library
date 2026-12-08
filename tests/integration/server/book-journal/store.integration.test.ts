import { afterAll, describe, expect } from 'vitest'
import {
  addEntry,
  deleteBookNote,
  deleteEntry,
  getBookNote,
  journalBooks,
  listEntries,
  saveBookNote,
  updateEntry,
} from '~/server/book-journal/store'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { deleteBook } from '~/server/user-books'
import { MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `journal-${++users}`, null)

const PROPHET: BookRef = refFor('the-prophet')

const mine = (day: string, body: string) => ({ day, body, source: 'mine' as const, question: null })

async function threeBooks(userId: number): Promise<BookRef[]> {
  const text = privateRef(await readyEbook(raw, userId))
  const audio = privateRef(await readyAudiobook(raw, userId))
  return [PROPHET, text, audio]
}

async function added(userId: number, book: BookRef, day: string, body: string) {
  const result = await addEntry(db(), userId, book, mine(day, body))
  if (typeof result === 'string') throw new Error(`not added: ${result}`)
  return result.row
}

describe('book notes', () => {
  it('keeps one note per book for a catalogue book, a private book and an audiobook, and saving again replaces it', async () => {
    const user = await newUser()
    for (const book of await threeBooks(user.id)) {
      expect(await getBookNote(db(), user.id, book)).toBeNull()
      const first = await saveBookNote(db(), user.id, book, 'First thoughts')
      expect(first).toEqual({ body: 'First thoughts', updatedAt: expect.any(Date) })
      const second = await saveBookNote(db(), user.id, book, 'Second thoughts')
      expect(second).toEqual({ body: 'Second thoughts', updatedAt: expect.any(Date) })
      if (first === 'missing' || second === 'missing') throw new Error('missing')
      expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime())
      expect(await getBookNote(db(), user.id, book)).toEqual(second)
    }
    expect(await raw`select 1 from book_notes`).toHaveLength(3)
  })

  it('deletes a note, and deleting one that isn’t there is false', async () => {
    const user = await newUser()
    await saveBookNote(db(), user.id, PROPHET, 'Thoughts')
    expect(await deleteBookNote(db(), user.id, PROPHET)).toBe(true)
    expect(await getBookNote(db(), user.id, PROPHET)).toBeNull()
    expect(await deleteBookNote(db(), user.id, PROPHET)).toBe(false)
  })

  it('won’t write or read a note on another reader’s private book', async () => {
    const owner = await newUser()
    const other = await newUser()
    const book = privateRef(await readyEbook(raw, owner.id))
    expect(await saveBookNote(db(), other.id, book, 'Mine now')).toBe('missing')
    await saveBookNote(db(), owner.id, book, 'Owner’s')
    expect(await getBookNote(db(), other.id, book)).toBeNull()
    expect(await deleteBookNote(db(), other.id, book)).toBe(false)
    expect(await getBookNote(db(), owner.id, book)).toMatchObject({ body: 'Owner’s' })
  })
})

describe('journal entries', () => {
  it('adds entries to each kind of book, listed newest day first, then newest made first', async () => {
    const user = await newUser()
    for (const book of await threeBooks(user.id)) {
      const early = await added(user.id, book, '2026-12-01', 'Day one')
      const late = await added(user.id, book, '2026-12-03', 'Day three')
      const sameDayLater = await added(user.id, book, '2026-12-01', 'Day one again')
      expect(early).toMatchObject({ book, day: '2026-12-01', body: 'Day one', source: 'mine', question: null })
      const listed = await listEntries(db(), user.id, book)
      expect(listed.map((e) => e.id)).toEqual([late.id, sameDayLater.id, early.id])
    }
  })

  it('keeps an answer from Ask with its question, and the day as a plain date in any server zone', async () => {
    const user = await newUser()
    const result = await addEntry(db(), user.id, PROPHET, {
      day: '2026-01-01',
      body: 'The answer',
      source: 'ask',
      question: 'Who speaks?',
    })
    expect(result).toEqual({
      created: true,
      row: {
        id: expect.any(String),
        book: PROPHET,
        day: '2026-01-01',
        body: 'The answer',
        source: 'ask',
        question: 'Who speaks?',
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      },
    })
  })

  it('refuses an entry past the per-book cap, then past the per-reader cap', async () => {
    const user = await newUser()
    await raw`
      insert into journal_entries (user_id, book_slug, day, body)
      select ${user.id}, 'the-prophet', '2026-12-01', 'entry ' || g from generate_series(1, ${MAX_ENTRIES_PER_BOOK}) g`
    expect(await addEntry(db(), user.id, PROPHET, mine('2026-12-02', 'One more'))).toBe('limit-book')
    await raw`
      insert into journal_entries (user_id, book_slug, day, body)
      select ${user.id}, 'book-' || (g / ${MAX_ENTRIES_PER_BOOK}), '2026-12-01', 'entry ' || g
      from generate_series(1, ${MAX_ENTRIES_PER_USER - MAX_ENTRIES_PER_BOOK}) g`
    expect(await addEntry(db(), user.id, refFor('a-new-book'), mine('2026-12-02', 'One more'))).toBe('limit-user')
  })

  it('won’t add to another reader’s private book', async () => {
    const owner = await newUser()
    const other = await newUser()
    const book = privateRef(await readyEbook(raw, owner.id))
    expect(await addEntry(db(), other.id, book, mine('2026-12-01', 'Sneaky'))).toBe('missing')
  })

  it('changes an entry’s day and text, each alone, and moves its time', async () => {
    const user = await newUser()
    const entry = await added(user.id, PROPHET, '2026-12-01', 'Before')
    const moved = await updateEntry(db(), user.id, entry.id, { day: '2026-11-30' })
    expect(moved).toMatchObject({ id: entry.id, day: '2026-11-30', body: 'Before' })
    const edited = await updateEntry(db(), user.id, entry.id, { body: 'After' })
    expect(edited).toMatchObject({ day: '2026-11-30', body: 'After', createdAt: entry.createdAt })
    expect(edited?.updatedAt.getTime()).toBeGreaterThanOrEqual(entry.updatedAt.getTime())
  })

  it('leaves another reader’s entry alone on update and delete', async () => {
    const owner = await newUser()
    const other = await newUser()
    const entry = await added(owner.id, PROPHET, '2026-12-01', 'Private')
    expect(await updateEntry(db(), other.id, entry.id, { body: 'Changed' })).toBeNull()
    expect(await deleteEntry(db(), other.id, entry.id)).toBe(false)
    expect(await listEntries(db(), owner.id, PROPHET)).toEqual([entry])
    expect(await listEntries(db(), other.id, PROPHET)).toEqual([])
    expect(await deleteEntry(db(), owner.id, entry.id)).toBe(true)
    expect(await listEntries(db(), owner.id, PROPHET)).toEqual([])
  })
})

describe('the books with a journal', () => {
  it('lists each book with a note or entries, with its count, whether it has a note and its last change, newest first', async () => {
    const user = await newUser()
    const other = await newUser()
    const text = privateRef(await readyEbook(raw, user.id))
    const audio = privateRef(await readyAudiobook(raw, user.id))
    await added(user.id, PROPHET, '2026-12-01', 'One')
    await added(user.id, PROPHET, '2026-12-02', 'Two')
    await saveBookNote(db(), user.id, text, 'A note only')
    await added(user.id, audio, '2026-12-01', 'Heard')
    await saveBookNote(db(), user.id, audio, 'And a note')
    await added(other.id, PROPHET, '2026-12-01', 'Someone else')
    await raw`update journal_entries set updated_at = '2026-12-01T10:00:00Z' where book_slug is not null`
    await raw`update book_notes set updated_at = '2026-12-02T10:00:00Z' where user_book_id = ${text.userBookId}`
    await raw`update book_notes set updated_at = '2026-12-03T10:00:00Z' where user_book_id = ${audio.userBookId}`
    await raw`update journal_entries set updated_at = '2026-11-01T10:00:00Z' where user_book_id = ${audio.userBookId}`

    expect(await journalBooks(db(), user.id)).toEqual([
      { book: audio, entries: 1, hasNote: true, updatedAt: new Date('2026-12-03T10:00:00Z') },
      { book: text, entries: 0, hasNote: true, updatedAt: new Date('2026-12-02T10:00:00Z') },
      { book: PROPHET, entries: 2, hasNote: false, updatedAt: new Date('2026-12-01T10:00:00Z') },
    ])
  })
})

describe('deleting', () => {
  it('a private book deletes its note and entries, and the user deletes the rest', async () => {
    const user = await newUser()
    const book = privateRef(await readyEbook(raw, user.id))
    await saveBookNote(db(), user.id, book, 'Gone soon')
    await added(user.id, book, '2026-12-01', 'Gone soon')
    await saveBookNote(db(), user.id, PROPHET, 'Kept')
    await added(user.id, PROPHET, '2026-12-01', 'Kept')
    await deleteBook(db(), user.id, book.userBookId)
    expect(await raw`select body from book_notes`).toEqual([{ body: 'Kept' }])
    expect(await raw`select body from journal_entries`).toEqual([{ body: 'Kept' }])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from book_notes`).toHaveLength(0)
    expect(await raw`select 1 from journal_entries`).toHaveLength(0)
  })
})
