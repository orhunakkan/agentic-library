import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { searchEveryBook } from '~/server/highlights/search'
import { MAX_SEARCH_HITS } from '~/shared/highlights/limits'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

describe('searchEveryBook', () => {
  it('answers the newest changed first, at most its cap, and says when there are more', async () => {
    const reader = await newReader(getDb())
    await raw`
      insert into highlights
        (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color, updated_at)
      select ${reader.id}, 'pride-and-prejudice', 'chapter-1', 1, n, n + 5, 'Whale ' || n, '', '', 'yellow',
        now() - make_interval(mins => n)
      from generate_series(1, ${MAX_SEARCH_HITS + 1}) as n`
    const found = await searchEveryBook(getDb(), reader.id, { q: 'whale' })
    expect(found.hits).toHaveLength(MAX_SEARCH_HITS)
    expect(found.hits[0]?.text).toBe('Whale 1')
    expect(found.more).toBe(true)
    expect(await searchEveryBook(getDb(), reader.id, { q: 'whale 101' })).toMatchObject({
      hits: [{ text: 'Whale 101', book: { slug: 'pride-and-prejudice', removed: false } }],
      more: false,
    })
  })
})
