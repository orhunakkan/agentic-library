import { readFileSync } from 'node:fs'
import { afterAll, describe, expect } from 'vitest'
import { loadEpubSource } from '~/server/book-files/source'
import { closeDb, getDb } from '~/server/db'
import { sniffImage } from '~/shared/import/image'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const PICTURE = new Uint8Array(readFileSync(new URL('../../../fixtures/images/tiny.png', import.meta.url)))
const reader = (name: string) => testUser(db(), name, null)

async function addPicture(bookId: string, n: number) {
  await raw`
    insert into user_book_images (book_id, n, media_type, bytes, width, height, sha256)
    values (${bookId}, ${n}, 'image/png', ${Buffer.from(PICTURE)}, 40, 60, ${String(n).repeat(64)})`
}

describe('loadEpubSource', () => {
  it('gathers a book’s details, chapters, pictures and cover, for its owner only', async () => {
    const ada = await reader('ada')
    const bob = await reader('bob')
    const id = await readyEbook(raw, ada.id, { title: 'Field Notes', chapters: ['One', 'Two'] })
    await raw`
      update user_books set description = 'About it.', isbn = '9780306406157', publisher = 'Folio',
        published_year = 2019, series = 'Notes', series_number = 2
      where id = ${id}`
    await addPicture(id, 2)
    await addPicture(id, 1)
    const other = await readyEbook(raw, ada.id)
    await addPicture(other, 3)

    const source = await loadEpubSource(db(), ada.id, id)
    expect(source).toMatchObject({
      id,
      title: 'Field Notes',
      author: 'Ada',
      language: 'en',
      direction: 'ltr',
      vertical: false,
      description: 'About it.',
      isbn: '9780306406157',
      publisher: 'Folio',
      publishedYear: 2019,
      articleUrl: null,
      chapters: [
        { title: 'One', pages: ['<p>Once.</p>'] },
        { title: 'Two', pages: ['<p>Once.</p>'] },
      ],
    })
    expect([...(source?.images.keys() ?? [])]).toEqual([1, 2])
    expect(source?.images.get(1)).toEqual({ mediaType: 'image/png', bytes: PICTURE })
    expect(sniffImage(source?.cover?.bytes ?? new Uint8Array())?.type).toBe('image/png')
    expect(await loadEpubSource(db(), bob.id, id)).toBeNull()
  })

  it('runs right to left for a right-to-left language, or a direction the reader chose', async () => {
    const ada = await reader('ada')
    const hebrew = await readyEbook(raw, ada.id)
    await raw`update user_books set language = 'he' where id = ${hebrew}`
    const chosen = await readyEbook(raw, ada.id)
    await raw`update user_books set text_direction = 'rtl' where id = ${chosen}`
    expect((await loadEpubSource(db(), ada.id, hebrew))?.direction).toBe('rtl')
    expect((await loadEpubSource(db(), ada.id, chosen))?.direction).toBe('rtl')
  })

  it('is vertical as the reader shows it: by its language and progression, or by choice', async () => {
    const ada = await reader('ada')
    const japanese = await readyEbook(raw, ada.id)
    await raw`update user_books set language = 'ja', page_progression = 'rtl' where id = ${japanese}`
    const chosen = await readyEbook(raw, ada.id)
    await raw`update user_books set language = 'ar', vertical = true where id = ${chosen}`
    for (const id of [japanese, chosen])
      expect(await loadEpubSource(db(), ada.id, id)).toMatchObject({ vertical: true, direction: 'ltr' })
  })

  it('gives an article’s address, and nothing for an audiobook or a book still uploading', async () => {
    const ada = await reader('ada')
    const article = await readyEbook(raw, ada.id, { articleUrl: 'https://example.com/post' })
    expect((await loadEpubSource(db(), ada.id, article))?.articleUrl).toBe('https://example.com/post')
    expect(await loadEpubSource(db(), ada.id, await readyAudiobook(raw, ada.id))).toBeNull()
    expect(await loadEpubSource(db(), ada.id, await readyEbook(raw, ada.id, { uploading: true }))).toBeNull()
  })
})
