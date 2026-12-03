import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { type BuiltChapter, chapterRows, deleteBookXray, saveChapter } from '~/server/xray/store'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const PRIDE: BookRef = refFor('pride-and-prejudice')

let users = 0
const reader = () => testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

async function privateBook(userId: number): Promise<BookRef> {
  const start = await startImport(
    db(),
    userId,
    { title: 'Notes', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Only', pages: ['<p>One.</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return refFor(privateBookSlug(start.id))
}

const chapter = (over: Partial<BuiltChapter> = {}): BuiltChapter => ({
  chapterIndex: 0,
  toPage: null,
  textHash: 'a'.repeat(64),
  model: 'claude-haiku-5-5',
  entries: [{ name: 'Mr. Darcy', kind: 'person', aliases: ['Darcy'], note: 'Proud.' }],
  inputTokens: 1_500,
  outputTokens: 300,
  ...over,
})

describe('the X-Ray store', () => {
  it('saves chapters and reads them back in reading order, for this reader and book only', async () => {
    const ada = await reader()
    const bob = await reader()
    expect(await saveChapter(db(), ada.id, PRIDE, chapter({ chapterIndex: 2 }))).toBe(true)
    expect(await saveChapter(db(), ada.id, PRIDE, chapter({ chapterIndex: 0 }))).toBe(true)
    await saveChapter(db(), ada.id, refFor('the-prophet'), chapter({ chapterIndex: 1 }))
    await saveChapter(db(), bob.id, PRIDE, chapter({ chapterIndex: 5 }))
    const rows = await chapterRows(db(), ada.id, PRIDE)
    expect(rows.map((r) => r.chapterIndex)).toEqual([0, 2])
    expect(rows[0]).toEqual({
      chapterIndex: 0,
      toPage: null,
      textHash: 'a'.repeat(64),
      model: 'claude-haiku-5-5',
      entries: [{ name: 'Mr. Darcy', kind: 'person', aliases: ['Darcy'], note: 'Proud.' }],
    })
  })

  it('replaces a partial row with a later build of the same chapter', async () => {
    const ada = await reader()
    await saveChapter(db(), ada.id, PRIDE, chapter({ toPage: 3, textHash: 'b'.repeat(64) }))
    await saveChapter(db(), ada.id, PRIDE, chapter({ toPage: null, entries: [] }))
    expect(await chapterRows(db(), ada.id, PRIDE)).toEqual([
      expect.objectContaining({ chapterIndex: 0, toPage: null, textHash: 'a'.repeat(64), entries: [] }),
    ])
  })

  it('saves nothing for a private book the reader doesn’t have', async () => {
    const ada = await reader()
    const bob = await reader()
    const bobs = await privateBook(bob.id)
    expect(await saveChapter(db(), ada.id, bobs, chapter())).toBe(false)
    expect(await raw`select 1 from xray_chapters`).toHaveLength(0)
  })

  it('deletes one book’s X-Ray and answers how many chapters it held', async () => {
    const ada = await reader()
    await saveChapter(db(), ada.id, PRIDE, chapter({ chapterIndex: 0 }))
    await saveChapter(db(), ada.id, PRIDE, chapter({ chapterIndex: 1 }))
    await saveChapter(db(), ada.id, refFor('the-prophet'), chapter())
    expect(await deleteBookXray(db(), ada.id, PRIDE)).toBe(2)
    expect(await chapterRows(db(), ada.id, PRIDE)).toEqual([])
    expect(await chapterRows(db(), ada.id, refFor('the-prophet'))).toHaveLength(1)
  })

  it('goes with the private book and with the account', async () => {
    const ada = await reader()
    const notes = await privateBook(ada.id)
    await saveChapter(db(), ada.id, notes, chapter())
    await saveChapter(db(), ada.id, PRIDE, chapter())
    await deleteBook(db(), ada.id, notes.userBookId as string)
    expect(await raw`select 1 from xray_chapters where user_book_id is not null`).toHaveLength(0)
    await raw`delete from users where id = ${ada.id}`
    expect(await raw`select 1 from xray_chapters`).toHaveLength(0)
  })
})
