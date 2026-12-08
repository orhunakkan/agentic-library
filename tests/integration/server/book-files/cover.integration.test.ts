import { readFileSync } from 'node:fs'
import { afterAll, describe, expect } from 'vitest'
import { newCover, setCover } from '~/server/book-details/store'
import { bookCoverImage } from '~/server/book-files/cover'
import { closeDb, getDb } from '~/server/db'
import { sniffImage } from '~/shared/import/image'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const COVER = new Uint8Array(readFileSync(new URL('../../../fixtures/images/cover.jpg', import.meta.url)))

describe('bookCoverImage', () => {
  it('gives the cover stored for the book, as it was stored', async () => {
    const ada = await testUser(db(), 'ada', null)
    const id = await readyEbook(raw, ada.id)
    await setCover(
      db(),
      ada.id,
      id,
      newCover(COVER, sniffImage(COVER) as NonNullable<ReturnType<typeof sniffImage>>, 'upload'),
    )
    expect(await bookCoverImage(db(), ada.id, { id, title: 'Read', author: 'Ada' })).toEqual({
      mediaType: 'image/jpeg',
      bytes: COVER,
    })
  })

  it('draws the cover Folio shows on the shelves, 600 by 900, when none is stored or it isn’t the reader’s', async () => {
    const ada = await testUser(db(), 'ada', null)
    const bob = await testUser(db(), 'bob', null)
    const id = await readyEbook(raw, ada.id)
    await setCover(
      db(),
      ada.id,
      id,
      newCover(COVER, sniffImage(COVER) as NonNullable<ReturnType<typeof sniffImage>>, 'upload'),
    )
    for (const userId of [bob.id, ada.id]) {
      const book = userId === ada.id ? await readyEbook(raw, ada.id) : id
      const cover = await bookCoverImage(db(), userId, { id: book, title: 'Read', author: 'Ada' })
      expect(cover.mediaType).toBe('image/png')
      expect(sniffImage(cover.bytes)).toEqual({ type: 'image/png', width: 600, height: 900 })
    }
  })
})
