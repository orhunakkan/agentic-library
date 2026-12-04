import { afterAll, describe, expect } from 'vitest'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import {
  finishBook,
  getStatus,
  listFinished,
  listReads,
  readAgain,
  setStatus,
  unfinish,
} from '~/server/reading-status/store'
import { deleteBook } from '~/server/user-books'
import { MAX_READS_PER_BOOK } from '~/shared/reading-status/status'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `status-${++users}`, null)
const PRIDE = refFor('pride-and-prejudice')

const readCount = async (userId: number) =>
  Number((await raw<{ n: string }[]>`select count(*) as n from book_reads where user_id = ${userId}`)[0]?.n)
const statusOf = async (userId: number) => (await getStatus(db(), userId, PRIDE)).stored?.status ?? null

describe('setStatus', () => {
  it('stores each status, and null deletes the row', async () => {
    const user = await newUser()
    for (const status of ['to_read', 'reading', 'did_not_finish'] as const) {
      expect(await setStatus(db(), user.id, PRIDE, status)).toBe('ok')
      expect(await statusOf(user.id)).toBe(status)
    }
    expect(await setStatus(db(), user.id, PRIDE, null)).toBe('ok')
    expect(await getStatus(db(), user.id, PRIDE)).toEqual({ stored: null, reads: 0, finishedAt: null })
    expect(await raw`select 1 from book_status`).toHaveLength(0)
  })

  it('adds a read when a book becomes finished, and nothing more when it already is', async () => {
    const user = await newUser()
    expect(await setStatus(db(), user.id, PRIDE, 'to_read')).toBe('ok')
    expect(await setStatus(db(), user.id, PRIDE, 'finished')).toBe('ok')
    const first = await getStatus(db(), user.id, PRIDE)
    expect(first).toMatchObject({ stored: { status: 'finished', stopped: null }, reads: 1 })
    expect(first.finishedAt).toBeInstanceOf(Date)
    expect(await setStatus(db(), user.id, PRIDE, 'finished')).toBe('ok')
    expect(await getStatus(db(), user.id, PRIDE)).toEqual(first)
  })

  it('takes the newest read off when the book leaves finished, for any other status or none', async () => {
    const user = await newUser()
    for (const next of ['to_read', 'reading', 'did_not_finish', null] as const) {
      await setStatus(db(), user.id, PRIDE, 'finished')
      expect(await readCount(user.id)).toBe(1)
      await setStatus(db(), user.id, PRIDE, next)
      expect(await readCount(user.id)).toBe(0)
      expect(await statusOf(user.id)).toBe(next)
    }
  })

  it('copies where the reader stopped into did not finish, or leaves it empty without a place', async () => {
    const user = await newUser()
    await setStatus(db(), user.id, PRIDE, 'did_not_finish')
    expect((await getStatus(db(), user.id, PRIDE)).stored?.stopped).toBeNull()
    await raw`
      insert into reading_places (user_id, book_slug, chapter, page, at, device)
      values (${user.id}, ${PRIDE.slug}, 'chapter-4', 3, now(), 'Safari on Mac')`
    await setStatus(db(), user.id, PRIDE, 'did_not_finish')
    expect((await getStatus(db(), user.id, PRIDE)).stored?.stopped).toEqual({ chapter: 'chapter-4', page: 3 })
    await raw`update reading_places set chapter = 'chapter-9', page = 1 where user_id = ${user.id}`
    expect((await getStatus(db(), user.id, PRIDE)).stored?.stopped).toEqual({ chapter: 'chapter-4', page: 3 })
    await setStatus(db(), user.id, PRIDE, 'reading')
    expect((await getStatus(db(), user.id, PRIDE)).stored?.stopped).toBeNull()
  })

  it('stops logging reads at the cap, and still changes the status', async () => {
    const user = await newUser()
    await raw`
      insert into book_reads (user_id, book_slug, finished_at)
      select ${user.id}, ${PRIDE.slug}, now() - make_interval(days => n)
      from generate_series(1, ${MAX_READS_PER_BOOK}) as n`
    await setStatus(db(), user.id, PRIDE, 'finished')
    expect(await statusOf(user.id)).toBe('finished')
    expect(await readCount(user.id)).toBe(MAX_READS_PER_BOOK)
  })

  it('keeps every earlier read when a finish past the cap, which logged none, is undone', async () => {
    const user = await newUser()
    await raw`
      insert into book_reads (user_id, book_slug, finished_at)
      select ${user.id}, ${PRIDE.slug}, now() - make_interval(days => n)
      from generate_series(1, ${MAX_READS_PER_BOOK}) as n`
    await setStatus(db(), user.id, PRIDE, 'finished')
    await setStatus(db(), user.id, PRIDE, 'reading')
    expect(await readCount(user.id)).toBe(MAX_READS_PER_BOOK)
    expect(await unfinish(db(), user.id, PRIDE)).toBe('ok')
    expect(await readCount(user.id)).toBe(MAX_READS_PER_BOOK - 1)
  })

  it('refuses another reader’s private book, and keeps each reader’s statuses to themselves', async () => {
    const ada = await newUser()
    const bob = await newUser()
    const ref = privateRef(await readyEbook(raw, ada.id))
    expect(await setStatus(db(), bob.id, ref, 'finished')).toBe('missing')
    expect(await setStatus(db(), bob.id, ref, null)).toBe('missing')
    expect(await readAgain(db(), bob.id, ref)).toBe('missing')
    expect(await finishBook(db(), bob.id, ref)).toBe('missing')
    expect(await raw`select 1 from book_status union all select 1 from book_reads`).toHaveLength(0)
    await setStatus(db(), ada.id, ref, 'finished')
    expect(await getStatus(db(), bob.id, ref)).toEqual({ stored: null, reads: 0, finishedAt: null })
    expect(await listFinished(db(), bob.id)).toEqual([])
    expect(await listReads(db(), bob.id)).toEqual([])
    expect((await getStatus(db(), ada.id, ref)).stored?.status).toBe('finished')
  })
})

describe('readAgain', () => {
  it('moves a finished book to reading and keeps its reads, so the next finish counts again', async () => {
    const user = await newUser()
    await setStatus(db(), user.id, PRIDE, 'finished')
    expect(await readAgain(db(), user.id, PRIDE)).toBe('ok')
    expect(await getStatus(db(), user.id, PRIDE)).toMatchObject({ stored: { status: 'reading' }, reads: 1 })
    expect(await finishBook(db(), user.id, PRIDE)).toBe('added')
    expect(await getStatus(db(), user.id, PRIDE)).toMatchObject({ stored: { status: 'finished' }, reads: 2 })
  })

  it('is invalid unless the book is finished', async () => {
    const user = await newUser()
    expect(await readAgain(db(), user.id, PRIDE)).toBe('invalid')
    for (const status of ['to_read', 'reading', 'did_not_finish'] as const) {
      await setStatus(db(), user.id, PRIDE, status)
      expect(await readAgain(db(), user.id, PRIDE)).toBe('invalid')
      expect(await statusOf(user.id)).toBe(status)
    }
  })
})

describe('finishBook', () => {
  it('adds a finish once, and answers exists while the book stays finished', async () => {
    const user = await newUser()
    await setStatus(db(), user.id, PRIDE, 'did_not_finish')
    expect(await finishBook(db(), user.id, PRIDE)).toBe('added')
    expect(await finishBook(db(), user.id, PRIDE)).toBe('exists')
    expect(await readCount(user.id)).toBe(1)
    expect(await statusOf(user.id)).toBe('finished')
  })
})

describe('unfinish', () => {
  it('moves a finished book to reading and takes its finish off', async () => {
    const user = await newUser()
    await setStatus(db(), user.id, PRIDE, 'finished')
    expect(await unfinish(db(), user.id, PRIDE)).toBe('ok')
    expect(await getStatus(db(), user.id, PRIDE)).toMatchObject({ stored: { status: 'reading' }, reads: 0 })
  })

  it('takes the newest read off a book that isn’t finished now, leaving its status, and is fine with none', async () => {
    const user = await newUser()
    await setStatus(db(), user.id, PRIDE, 'finished')
    await readAgain(db(), user.id, PRIDE)
    await finishBook(db(), user.id, PRIDE)
    await setStatus(db(), user.id, PRIDE, 'did_not_finish')
    expect(await getStatus(db(), user.id, PRIDE)).toMatchObject({ stored: { status: 'did_not_finish' }, reads: 1 })
    expect(await unfinish(db(), user.id, PRIDE)).toBe('ok')
    expect(await getStatus(db(), user.id, PRIDE)).toMatchObject({ stored: { status: 'did_not_finish' }, reads: 0 })
    expect(await unfinish(db(), user.id, PRIDE)).toBe('ok')
    expect(await getStatus(db(), user.id, PRIDE)).toMatchObject({ stored: { status: 'did_not_finish' }, reads: 0 })
  })

  it('refuses another reader’s private book', async () => {
    const ada = await newUser()
    const bob = await newUser()
    const ref = privateRef(await readyEbook(raw, ada.id))
    await setStatus(db(), ada.id, ref, 'finished')
    expect(await unfinish(db(), bob.id, ref)).toBe('missing')
    expect(await getStatus(db(), ada.id, ref)).toMatchObject({ stored: { status: 'finished' }, reads: 1 })
  })
})

describe('listFinished and listReads', () => {
  it('list each finished book once with its newest read and count, and every read, newest first', async () => {
    const user = await newUser()
    const ref = privateRef(await readyEbook(raw, user.id))
    await raw`
      insert into book_reads (user_id, book_slug, finished_at)
      values (${user.id}, ${PRIDE.slug}, '2025-03-01T10:00:00Z'), (${user.id}, ${PRIDE.slug}, '2026-02-01T10:00:00Z')`
    await raw`insert into book_status (user_id, book_slug, status) values (${user.id}, ${PRIDE.slug}, 'reading')`
    await raw`
      insert into book_reads (user_id, user_book_id, finished_at) values (${user.id}, ${ref.userBookId}, '2026-01-01T10:00:00Z')`
    await raw`insert into book_status (user_id, user_book_id, status) values (${user.id}, ${ref.userBookId}, 'finished')`
    await raw`
      insert into book_status (user_id, book_slug, status, changed_at)
      values (${user.id}, 'the-prophet', 'finished', '2024-05-01T10:00:00Z')`
    await raw`insert into book_status (user_id, book_slug, status) values (${user.id}, 'emma', 'to_read')`

    expect(await listFinished(db(), user.id)).toEqual([
      { ref: PRIDE, finishedAt: new Date('2026-02-01T10:00:00Z'), reads: 2 },
      { ref, finishedAt: new Date('2026-01-01T10:00:00Z'), reads: 1 },
      { ref: refFor('the-prophet'), finishedAt: new Date('2024-05-01T10:00:00Z'), reads: 0 },
    ])
    expect(await listReads(db(), user.id)).toEqual([
      { ref: PRIDE, finishedAt: new Date('2026-02-01T10:00:00Z') },
      { ref, finishedAt: new Date('2026-01-01T10:00:00Z') },
      { ref: PRIDE, finishedAt: new Date('2025-03-01T10:00:00Z') },
    ])
  })
})

describe('the cascades', () => {
  it('delete a private book’s status and reads with the book, and everything with the reader', async () => {
    const user = await newUser()
    const id = await readyEbook(raw, user.id)
    await setStatus(db(), user.id, privateRef(id), 'finished')
    await setStatus(db(), user.id, PRIDE, 'finished')
    expect(await deleteBook(db(), user.id, id)).toBe(true)
    expect(await listReads(db(), user.id)).toEqual([{ ref: PRIDE, finishedAt: expect.any(Date) }])
    expect(await raw`select book_slug from book_status`).toEqual([{ book_slug: PRIDE.slug }])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from book_status union all select 1 from book_reads`).toHaveLength(0)
  })
})
