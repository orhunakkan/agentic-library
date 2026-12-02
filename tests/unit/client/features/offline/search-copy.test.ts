import { beforeEach, describe, expect, it, vi } from 'vitest'
import { searchCopy } from '~/client/features/offline/search-copy'
import { CHECK_WINDOW_MS, type OfflineEnv, readCopy, removeDownload, saveBook } from '~/client/features/offline/store'
import { IN_BOOK_HIT_LIMIT, searchBook } from '~/shared/content/book-search'
import type { ChapterBook } from '~/shared/content/schema'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { catalogueCopy, fileServer, PRIVATE_SLUG, privateCopy } from '../../../../fixtures/offline-books'

let storage: FakeCacheStorage
let env: OfflineEnv
let now: number

beforeEach(() => {
  storage = new FakeCacheStorage()
  storage.fetcher = fileServer().fetcher
  now = 5_000_000
  env = { caches: storage.api, storage: memoryStorage(), now: () => now }
})

describe('searchCopy', () => {
  it('searches a downloaded copy as the server would search the book', async () => {
    const copy = catalogueCopy()
    await saveBook(copy, {}, env)
    const hits = await searchCopy('essays', 's1', env)
    expect(hits).toEqual(searchBook(copy.content, 's1', { limit: IN_BOOK_HIT_LIMIT }))
    expect(hits).toHaveLength(1)
    expect(hits?.[0]?.href).toBe('/read/essays/self-reliance')
  })

  it('stops at the book page’s limit of matches', async () => {
    const pages = Array.from({ length: IN_BOOK_HIT_LIMIT + 5 }, (_, i) => `<p>word ${i}</p>`)
    const content: ChapterBook = {
      kind: 'chapter',
      slug: 'essays',
      chapters: [{ id: 'ch_1', slug: 'history', title: 'History', pages }],
    }
    await saveBook(catalogueCopy({ content, pictures: [] }), {}, env)
    expect(await searchCopy('essays', 'word', env)).toHaveLength(IN_BOOK_HIT_LIMIT)
  })

  it('is null for a book with no copy on this device, or a browser with no Cache Storage', async () => {
    expect(await searchCopy('essays', 's1', env)).toBeNull()
    expect(await searchCopy('essays', 's1', { ...env, caches: null })).toBeNull()
  })

  it('is null for a private copy 30 days after its last check, and leaves the copy for the reader to remove', async () => {
    await saveBook(privateCopy(), {}, env)
    expect(await searchCopy(PRIVATE_SLUG, 'dew', env)).toHaveLength(1)
    now += CHECK_WINDOW_MS + 1
    expect(await searchCopy(PRIVATE_SLUG, 'dew', env)).toBeNull()
    expect(await readCopy(PRIVATE_SLUG, env)).not.toBeNull()
  })

  it('reads and parses the copy once for several queries', async () => {
    await saveBook(catalogueCopy(), {}, env)
    const parse = vi.spyOn(Response.prototype, 'json')
    expect(await searchCopy('essays', 'h1', env)).toHaveLength(1)
    expect(await searchCopy('essays', 'h2', env)).toHaveLength(1)
    expect(await searchCopy('essays', 's1', env)).toHaveLength(1)
    expect(parse).toHaveBeenCalledTimes(1)
  })

  it('searches a copy saved again since, and nothing once the copy is removed', async () => {
    await saveBook(catalogueCopy(), {}, env)
    expect(await searchCopy('essays', 'dawn', env)).toEqual([])
    const content: ChapterBook = {
      kind: 'chapter',
      slug: 'essays',
      chapters: [{ id: 'ch_1', slug: 'history', title: 'History', pages: ['<p>dawn</p>'] }],
    }
    now += 1000
    await saveBook(catalogueCopy({ content, pictures: [] }), {}, env)
    expect(await searchCopy('essays', 'dawn', env)).toHaveLength(1)
    await removeDownload('essays', env)
    expect(await searchCopy('essays', 'dawn', env)).toBeNull()
  })
})
