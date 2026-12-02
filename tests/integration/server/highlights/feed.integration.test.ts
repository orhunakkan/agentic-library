import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { highlightCounts } from '~/server/highlights/feed'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

async function highlight(userId: number, book: { slug?: string; id?: string }) {
  await raw`
    insert into highlights
      (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
    values (${userId}, ${book.slug ?? null}, ${book.id ?? null}, 'one', 1, 0, 4, 'Once', '', '', 'yellow')`
}

describe('highlightCounts', () => {
  it('counts the reader’s highlights in each book by slug, and none of another reader’s', async () => {
    const ann = await testUser(getDb(), 'ann', PASSWORD_HASH)
    const bob = await testUser(getDb(), 'bob', PASSWORD_HASH)
    const mine = await readyEbook(raw, ann.id)
    await highlight(ann.id, { slug: 'pride-and-prejudice' })
    await highlight(ann.id, { slug: 'pride-and-prejudice' })
    await highlight(ann.id, { id: mine })
    await highlight(bob.id, { slug: 'the-prophet' })
    expect(await highlightCounts(getDb(), ann.id)).toEqual(
      new Map([
        ['pride-and-prejudice', 2],
        [privateBookSlug(mine), 1],
      ]),
    )
  })
})
