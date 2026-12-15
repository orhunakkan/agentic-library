import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  forgetAllMarks,
  forgetMarksNotOf,
  MARKS_CACHE,
  type MarksLoaders,
  marksToSave,
  marksUrl,
  readMarks,
  refreshMarksIfDownloaded,
  removeMarks,
  saveMarks,
  saveMarksIfDownloaded,
  snapshotMarks,
} from '~/client/features/offline/marks-store'
import { type OfflineEnv, saveBook } from '~/client/features/offline/store'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { HighlightView } from '~/shared/highlights/group'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { catalogueCopy, fileServer } from '../../../../fixtures/offline-books'

let storage: FakeCacheStorage
let env: OfflineEnv

beforeEach(() => {
  storage = new FakeCacheStorage()
  storage.fetcher = fileServer().fetcher
  env = { caches: storage.api, storage: memoryStorage(), now: () => 42 }
})

const highlight: HighlightView = {
  id: '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b',
  color: 'green',
  style: 'fill',
  note: 'Mine.',
  tags: [],
  text: 'a passage',
  status: 'ok',
  place: {
    chapterIndex: 0,
    chapterTitle: 'One',
    chapter: 'one',
    page: 1,
    pageHref: '/read/essays/one',
    href: '/read/essays/one#highlight-0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b',
    label: 'Ch. 1',
    position: 0,
    start: 0,
    end: 9,
  },
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
}

const bookmark: BookmarkView = {
  id: 'b1',
  status: 'ok',
  opening: 'It is',
  place: {
    chapterIndex: 0,
    chapterTitle: 'One',
    chapter: 'one',
    page: 1,
    pageHref: '/read/essays/one',
    label: 'Ch. 1',
    position: 0,
  },
  createdAt: '2026-12-03T10:00:00.000Z',
}

const marks = (account = 'ada', book = 'essays') => ({ account, book, highlights: [highlight], bookmarks: [bookmark] })

describe('saveMarks and readMarks', () => {
  it('keep a book’s highlights and bookmarks in their own cache, stamped with when', async () => {
    await saveMarks(marks(), env)
    expect(storage.caches.get(MARKS_CACHE)?.paths()).toEqual([marksUrl('essays')])
    expect(await readMarks('essays', env)).toEqual({ v: 1, ...marks(), savedAt: 42 })
  })

  it('read nothing where there is no snapshot, no cache, or no Cache Storage, and never make the cache', async () => {
    expect(await readMarks('essays', env)).toBeNull()
    expect(await storage.keys()).toEqual([])
    await saveMarks(marks(), env)
    expect(await readMarks('other', env)).toBeNull()
    expect(await readMarks('essays', { ...env, caches: null })).toBeNull()
    await saveMarks(marks(), { ...env, caches: null })
  })

  it('read a snapshot of a shape they don’t know, or of another book, as none', async () => {
    const cache = await storage.open(MARKS_CACHE)
    const put = (body: unknown) => cache.put(marksUrl('essays'), Response.json(body))
    for (const bad of [
      'x',
      { v: 2, ...marks(), savedAt: 1 },
      { v: 1, ...marks(), account: 5, savedAt: 1 },
      { v: 1, ...marks(), savedAt: 'now' },
      { v: 1, ...marks(), highlights: [{ id: 'x' }], savedAt: 1 },
      { v: 1, ...marks(), highlights: [{ ...highlight, tags: 'stoicism' }], savedAt: 1 },
      { v: 1, ...marks(), highlights: [{ ...highlight, tags: [5] }], savedAt: 1 },
      { v: 1, ...marks(), highlights: [{ ...highlight, style: 'wavy' }], savedAt: 1 },
      { v: 1, ...marks(), bookmarks: 'none', savedAt: 1 },
      { v: 1, ...marks('ada', 'other'), savedAt: 1 },
    ]) {
      await put(bad)
      expect(await readMarks('essays', env), JSON.stringify(bad)).toBeNull()
    }
    await cache.put(marksUrl('essays'), new Response('not json'))
    expect(await readMarks('essays', env)).toBeNull()
  })

  it('read a download made before highlights had tags, giving each highlight none', async () => {
    const { tags: _, ...older } = highlight
    const cache = await storage.open(MARKS_CACHE)
    await cache.put(marksUrl('essays'), Response.json({ v: 1, ...marks(), highlights: [older], savedAt: 7 }))
    expect(await readMarks('essays', env)).toEqual({ v: 1, ...marks(), savedAt: 7 })
  })

  it('read a download made before highlights had styles, showing each highlight as a fill', async () => {
    const { style: _, ...older } = highlight
    const cache = await storage.open(MARKS_CACHE)
    await cache.put(marksUrl('essays'), Response.json({ v: 1, ...marks(), highlights: [older], savedAt: 7 }))
    expect(await readMarks('essays', env)).toEqual({ v: 1, ...marks(), savedAt: 7 })
  })

  it('keep a highlight’s style', async () => {
    await saveMarks({ ...marks(), highlights: [{ ...highlight, style: 'underline' }] }, env)
    expect((await readMarks('essays', env))?.highlights[0]?.style).toBe('underline')
  })

  it('keep a highlight’s tags', async () => {
    const tagged = { ...marks(), highlights: [{ ...highlight, tags: ['stoicism', 'quotes'] }] }
    await saveMarks(tagged, env)
    expect((await readMarks('essays', env))?.highlights[0]?.tags).toEqual(['stoicism', 'quotes'])
  })
})

describe('removing snapshots', () => {
  it('removeMarks takes one book’s, forgetAllMarks the whole cache', async () => {
    await saveMarks(marks(), env)
    await saveMarks(marks('ada', 'notes'), env)
    await removeMarks('essays', env)
    expect(storage.caches.get(MARKS_CACHE)?.paths()).toEqual([marksUrl('notes')])
    await forgetAllMarks(env)
    expect(await storage.keys()).toEqual([])
    await removeMarks('essays', env)
  })

  it('forgetMarksNotOf keeps the account’s own and deletes the rest, unreadable ones too', async () => {
    await saveMarks(marks('ada', 'essays'), env)
    await saveMarks(marks('bea', 'notes'), env)
    await (await storage.open(MARKS_CACHE)).put(marksUrl('broken'), new Response('x'))
    await forgetMarksNotOf('ada', env)
    expect(storage.caches.get(MARKS_CACHE)?.paths()).toEqual([marksUrl('essays')])
    await forgetMarksNotOf('ada', { ...env, caches: null })
  })
})

describe('marksToSave', () => {
  const entry = <T>(item: T, pending = false) => ({ ...item, key: 'k', pending })
  const ready = <T>(items: T[]) => ({ state: 'ready' as const, items })

  it('gives both lists without their keys once both are ready and nothing is on its way', () => {
    expect(marksToSave(ready([entry(highlight)]), ready([entry(bookmark)]))).toEqual({
      highlights: [highlight],
      bookmarks: [bookmark],
    })
  })

  it('gives nothing while a list isn’t ready or a change is on its way', () => {
    expect(marksToSave({ state: 'loading', items: [] }, ready([]))).toBeNull()
    expect(marksToSave(ready([]), { state: 'unavailable', items: [] })).toBeNull()
    expect(marksToSave(ready([entry(highlight, true)]), ready([]))).toBeNull()
    expect(marksToSave(ready([]), ready([entry(bookmark, true)]))).toBeNull()
  })
})

describe('saveMarksIfDownloaded', () => {
  it('writes the snapshot only for a book downloaded on this device', async () => {
    const { highlights, bookmarks } = marks()
    expect(await saveMarksIfDownloaded({ account: 'ada', book: 'essays', highlights, bookmarks }, env)).toBe(false)
    expect(await readMarks('essays', env)).toBeNull()
    await saveBook(catalogueCopy(), {}, env)
    expect(await saveMarksIfDownloaded({ account: 'ada', book: 'essays', highlights, bookmarks }, env)).toBe(true)
    expect(await readMarks('essays', env)).toMatchObject({ account: 'ada', highlights })
  })
})

describe('snapshotMarks', () => {
  const loaders = (over: Partial<MarksLoaders> = {}): MarksLoaders => ({
    highlights: vi.fn<MarksLoaders['highlights']>(async () => ({ state: 'ready', highlights: [highlight] })),
    bookmarks: vi.fn<MarksLoaders['bookmarks']>(async () => ({ state: 'ready', bookmarks: [bookmark] })),
    ...over,
  })

  it('loads both lists once and writes them as the account’s', async () => {
    const load = loaders()
    expect(await snapshotMarks('essays', 'ada', load, env)).toBe(true)
    expect(load.highlights).toHaveBeenCalledExactlyOnceWith('essays')
    expect(load.bookmarks).toHaveBeenCalledExactlyOnceWith('essays')
    expect(await readMarks('essays', env)).toEqual({ v: 1, ...marks(), savedAt: 42 })
  })

  it('writes nothing when a list doesn’t load, and never throws', async () => {
    const refused = loaders({ bookmarks: async () => ({ state: 'signed_out' }) })
    expect(await snapshotMarks('essays', 'ada', refused, env)).toBe(false)
    const thrown = loaders({
      highlights: async () => {
        throw new Error('offline')
      },
    })
    expect(await snapshotMarks('essays', 'ada', thrown, env)).toBe(false)
    expect(await readMarks('essays', env)).toBeNull()
  })
})

describe('refreshMarksIfDownloaded', () => {
  const load: MarksLoaders = {
    highlights: async () => ({ state: 'ready', highlights: [highlight] }),
    bookmarks: async () => ({ state: 'ready', bookmarks: [] }),
  }

  it('loads the lists again for a book downloaded here, and leaves any other alone', async () => {
    expect(await refreshMarksIfDownloaded('essays', 'ada', load, env)).toBe(false)
    expect(await readMarks('essays', env)).toBeNull()
    await saveBook(catalogueCopy(), {}, env)
    expect(await refreshMarksIfDownloaded('essays', 'ada', load, env)).toBe(true)
    expect(await readMarks('essays', env)).toMatchObject({ account: 'ada', highlights: [highlight], bookmarks: [] })
  })
})

describe('stopSavingMarks', () => {
  it('keeps any later write from bringing back a snapshot for the rest of the page, as after signing out', async () => {
    vi.resetModules()
    const fresh = await import('~/client/features/offline/marks-store')
    fresh.stopSavingMarks()
    await fresh.saveMarks(marks(), env)
    expect(await storage.keys()).toEqual([])
  })
})
