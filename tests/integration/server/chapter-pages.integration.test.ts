import { afterAll, describe, expect } from 'vitest'
import { chapterPages } from '~/server/chapter-pages'
import { closeDb, getDb } from '~/server/db'
import type { BookBlock } from '~/shared/import/blocks'
import { readyEbook } from '../../support/server/audiobooks'
import { it, raw } from '../../support/server/db-test'
import { newReader } from '../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const paragraph = (text: string): BookBlock => ({ type: 'paragraph', runs: [{ text }] })
const picture = (image: number): BookBlock => ({ type: 'image', image, alt: 'A map' })

describe('chapterPages', () => {
  it('renders a chapter’s blocks, escaped, with the book’s own pictures at their addresses', async () => {
    const reader = await newReader(getDb())
    const id = await readyEbook(raw, reader.id)
    await raw`
      insert into user_book_images (book_id, n, media_type, bytes, width, height, sha256)
      values (${id}, 1, 'image/png', ${Buffer.from('png')}, 640, 480, ${'0'.repeat(64)})`
    const pages = await chapterPages(getDb(), reader.id, id, {
      title: 'One',
      blocks: [paragraph('1 < 2'), picture(1)],
    })
    expect(pages).toEqual([expect.stringContaining('1 &lt; 2')])
    expect(pages[0]).toContain(`src="/account/books/${id}/images/1"`)
    expect(pages[0]).toContain('width="640"')
  })

  it('answers invalid for a picture the book doesn’t have, or another reader’s has, and empty for nothing to read', async () => {
    const reader = await newReader(getDb())
    const id = await readyEbook(raw, reader.id)
    const pages = (blocks: BookBlock[], userId = reader.id) =>
      chapterPages(getDb(), userId, id, { title: 'One', blocks })
    expect(await pages([picture(2)])).toBe('invalid')
    const other = await newReader(getDb())
    expect(await pages([picture(1)], other.id)).toBe('invalid')
    expect(await pages([])).toBe('empty')
  })
})
