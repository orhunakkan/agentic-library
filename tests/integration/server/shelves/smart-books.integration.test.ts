import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { smartShelfPicker } from '~/server/shelves/smart-books'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const book = (slug: string, more: { author?: string; hasAudio?: boolean; isArticle?: boolean } = {}) => ({
  slug,
  author: 'Ada',
  hasAudio: false,
  isArticle: false,
  ...more,
})

describe('smartShelfPicker', () => {
  it('picks the caller’s books by their kind, author and audio, in the order given', async () => {
    const reader = await newReader(getDb())
    const books = [book('c', { isArticle: true }), book('b', { hasAudio: true }), book('a', { author: 'Bob' })]
    const pick = await smartShelfPicker(getDb(), reader.id, books)
    const slugs = (rules: Parameters<typeof pick>[0]) => pick(rules).map((picked) => picked.slug)
    expect(slugs({ author: 'ada' })).toEqual(['c', 'b'])
    expect(slugs({ kind: 'article' })).toEqual(['c'])
    expect(slugs({ audio: true })).toEqual(['b'])
    expect(slugs({})).toEqual([])
  })

  it('picks by this reader’s statuses and stars, not another’s', async () => {
    const reader = await newReader(getDb())
    const other = await newReader(getDb())
    const read = 'pride-and-prejudice'
    for (const [userId, slug] of [
      [reader.id, read],
      [other.id, 'the-prophet'],
    ] as const) {
      await raw`insert into book_status (user_id, book_slug, status) values (${userId}, ${slug}, 'finished')`
      await raw`insert into book_ratings (user_id, book_slug, stars) values (${userId}, ${slug}, 5)`
    }
    const pick = await smartShelfPicker(getDb(), reader.id, [book(read), book('the-prophet')])
    expect(pick({ statuses: ['finished'] }).map((picked) => picked.slug)).toEqual([read])
    expect(pick({ rating: 4 }).map((picked) => picked.slug)).toEqual([read])
    expect(pick({ statuses: ['none'], rating: 'unrated' }).map((picked) => picked.slug)).toEqual(['the-prophet'])
  })
})
