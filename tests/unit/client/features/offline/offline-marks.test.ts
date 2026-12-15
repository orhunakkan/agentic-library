import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HighlightLoadAnswer } from '~/client/features/highlights/highlight-list'
import { saveMarks } from '~/client/features/offline/marks-store'
import {
  bookmarkViewAt,
  highlightViewAt,
  type OfflineMarksContext,
  offlineBookmarkDeps,
  offlineHighlightDeps,
  withPendingBookmarks,
  withPendingHighlights,
} from '~/client/features/offline/offline-marks'
import { createPendingChanges, PENDING_KEY, QUEUE_FULL } from '~/client/features/offline/pending-changes'
import { type OfflineEnv, saveBook } from '~/client/features/offline/store'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { ChapterBook } from '~/shared/content/schema'
import type { HighlightView } from '~/shared/highlights/group'
import { bookPages } from '~/shared/highlights/page-text'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { catalogueCopy, fileServer } from '../../../../fixtures/offline-books'

const BOOK = 'essays'
const TEXT = 'There is one mind common to all individual men.'
const content: ChapterBook = {
  kind: 'chapter',
  slug: BOOK,
  chapters: [
    { id: 'ch_1', slug: 'history', title: 'History', pages: ['<p>Intro.</p>', `<p>${TEXT}</p>`] },
    { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p>Trust thyself.</p>'] },
  ],
}
const pages = bookPages(content)
const ID = '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b'
const AT = Date.UTC(2026, 11, 3, 12)
const request = {
  book: BOOK,
  position: { chapter: 'history', page: 2 },
  start: 9,
  end: 17,
  text: 'one mind',
  color: 'green' as const,
}

describe('highlightViewAt', () => {
  it('shows the tags a create carries, and none when it carries none', () => {
    expect(highlightViewAt(pages, { ...request, tags: ['stoicism'] }, ID, AT)).toMatchObject({ tags: ['stoicism'] })
    expect(highlightViewAt(pages, request, ID, AT)).toMatchObject({ tags: [] })
  })

  it('shows the style a create carries, and a fill when it carries none', () => {
    expect(highlightViewAt(pages, { ...request, style: 'underline' }, ID, AT)).toMatchObject({ style: 'underline' })
    expect(highlightViewAt(pages, request, ID, AT)).toMatchObject({ style: 'fill' })
  })

  it('places a new highlight on the copy’s page, as the server would show it', () => {
    expect(highlightViewAt(pages, request, ID, AT)).toEqual({
      id: ID,
      color: 'green',
      style: 'fill',
      note: null,
      tags: [],
      text: 'one mind',
      status: 'ok',
      place: {
        chapterIndex: 0,
        chapterTitle: 'History',
        chapter: 'history',
        page: 2,
        pageHref: '/read/essays/history/2',
        href: `/read/essays/history/2#highlight-${ID}`,
        label: pages[1]?.label,
        position: 1,
        start: 9,
        end: 17,
      },
      createdAt: new Date(AT).toISOString(),
      updatedAt: new Date(AT).toISOString(),
    })
  })

  it('answers stale when the passage isn’t on the page, and null for a page the copy hasn’t', () => {
    expect(highlightViewAt(pages, { ...request, text: 'two minds' }, ID, AT)).toBe('stale')
    expect(highlightViewAt(pages, { ...request, end: 999 }, ID, AT)).toBe('stale')
    expect(highlightViewAt(pages, { ...request, position: { chapter: 'history', page: 9 } }, ID, AT)).toBeNull()
  })
})

describe('bookmarkViewAt', () => {
  it('places a bookmark on the copy’s page, opening with its first words', () => {
    expect(bookmarkViewAt(pages, { chapter: 'self-reliance', page: 1 }, 'offline-1', AT)).toEqual({
      id: 'offline-1',
      status: 'ok',
      opening: 'Trust thyself.',
      place: {
        chapterIndex: 1,
        chapterTitle: 'Self-Reliance',
        chapter: 'self-reliance',
        page: 1,
        pageHref: '/read/essays/self-reliance',
        label: pages[2]?.label,
        position: 2,
      },
      createdAt: new Date(AT).toISOString(),
    })
    expect(bookmarkViewAt(pages, { chapter: 'nowhere', page: 1 }, 'offline-1', AT)).toBeNull()
  })
})

const saved = (id: string, over: Partial<HighlightView> = {}): HighlightView => {
  const view = highlightViewAt(pages, request, id, AT)
  if (!view || view === 'stale') throw new Error('fixture passage not found')
  return { ...view, ...over }
}

const savedBookmark = (id: string, chapter = 'history', page = 1): BookmarkView => {
  const view = bookmarkViewAt(pages, { chapter, page }, id, AT)
  if (!view) throw new Error('fixture page not found')
  return view
}

describe('laying the queue over a snapshot', () => {
  it('adds highlights made offline, applies changes, and leaves out deleted ones', () => {
    const snapshot = [saved('a'), saved('b'), saved('c')]
    const pending = {
      created: [saved(ID), saved('a')],
      changed: new Map([['b', { color: 'pink' as const, note: 'Later.' }]]),
      deleted: new Set(['c']),
    }
    expect(withPendingHighlights(snapshot, pending)).toEqual([
      saved('a'),
      saved('b', { color: 'pink', note: 'Later.' }),
      saved(ID),
    ])
  })

  it('lays queued tags over a highlight, keeping what wasn’t changed, and clears them with []', () => {
    const snapshot = [saved('a', { tags: ['old'] }), saved('b', { tags: ['kept'], note: 'Mine.' })]
    const pending = {
      created: [],
      changed: new Map([
        ['a', { tags: [] }],
        ['b', { tags: ['stoicism', 'quotes'] }],
      ]),
      deleted: new Set<string>(),
    }
    expect(withPendingHighlights(snapshot, pending)).toEqual([
      saved('a', { tags: [] }),
      saved('b', { tags: ['stoicism', 'quotes'], note: 'Mine.' }),
    ])
    const recoloured = { ...pending, changed: new Map([['b', { color: 'pink' as const }]]) }
    expect(withPendingHighlights(snapshot, recoloured)[1]?.tags).toEqual(['kept'])
  })

  it('lays a queued style over a highlight, and keeps the one it had when the change names none', () => {
    const snapshot = [saved('a'), saved('b', { style: 'underline' })]
    const pending = {
      created: [],
      changed: new Map([
        ['a', { style: 'strikethrough' as const }],
        ['b', { color: 'pink' as const }],
      ]),
      deleted: new Set<string>(),
    }
    expect(withPendingHighlights(snapshot, pending)).toEqual([
      saved('a', { style: 'strikethrough' }),
      saved('b', { style: 'underline', color: 'pink' }),
    ])
  })

  it('applies changes and deletes queued after a create to that create too', () => {
    const pending = {
      created: [saved(ID), saved('gone')],
      changed: new Map([[ID, { note: 'Later.' }]]),
      deleted: new Set(['gone']),
    }
    expect(withPendingHighlights([], pending)).toEqual([saved(ID, { note: 'Later.' })])
  })

  it('leaves out a bookmark made offline whose removal is queued after it', () => {
    const pending = { created: [savedBookmark('offline-1')], deleted: new Set(['offline-1']) }
    expect(withPendingBookmarks([], pending)).toEqual([])
  })

  it('adds bookmarks made offline and leaves out removed ones', () => {
    const snapshot = [savedBookmark('a'), savedBookmark('b')]
    const pending = { created: [savedBookmark('offline-1', 'self-reliance')], deleted: new Set(['a']) }
    expect(withPendingBookmarks(snapshot, pending)).toEqual([
      savedBookmark('b'),
      savedBookmark('offline-1', 'self-reliance'),
    ])
  })
})

let caches: FakeCacheStorage
let context: OfflineMarksContext
let storage: Storage
let ids: number

beforeEach(async () => {
  caches = new FakeCacheStorage()
  caches.fetcher = fileServer().fetcher
  storage = memoryStorage()
  const env: OfflineEnv = { caches: caches.api, storage, now: () => AT }
  ids = 0
  context = {
    env,
    queue: createPendingChanges(() => storage),
    now: () => AT,
    newId: () => [ID, '1c7a4d2f-3b5e-4f90-8b2c-4d6e8f0a2b3c'][ids++] ?? 'no-more-ids',
  }
  await saveBook(catalogueCopy({ content }), {}, env)
  await saveMarks({ account: 'ada', book: BOOK, highlights: [saved('a')], bookmarks: [savedBookmark('b1')] }, env)
})

const queued = () => JSON.parse(storage.getItem(PENDING_KEY) ?? 'null')?.changes ?? []

describe('offlineHighlightDeps', () => {
  const deps = () => offlineHighlightDeps(BOOK, 'ada', vi.fn(), context)
  const ready = (answer: HighlightLoadAnswer) => (answer.state === 'ready' ? answer.highlights : null)

  it('loads the snapshot with the queue laid over it', async () => {
    const highlights = deps()
    await highlights.remove('a')
    await highlights.create(request)
    expect(ready(await highlights.load(BOOK))?.map((h) => h.id)).toEqual([ID])
  })

  it('loads nothing from another account’s snapshot, or none', async () => {
    expect(await offlineHighlightDeps(BOOK, 'bea', vi.fn(), context).load(BOOK)).toEqual({ state: 'unavailable' })
    expect(await deps().load('emma')).toEqual({ state: 'unavailable' })
  })

  it('queues a new highlight under an id made here and answers what the queue holds at once', async () => {
    const result = await deps().create(request)
    expect(result).toEqual({ ok: true, value: saved(ID) })
    expect(queued()).toEqual([{ kind: 'highlight-create', id: ID, book: BOOK, request, view: saved(ID), at: AT }])
  })

  it('refuses a passage not on the copy’s page, and a page the copy hasn’t', async () => {
    expect(await deps().create({ ...request, text: 'two minds' })).toEqual({ ok: false, problem: 'stale' })
    const nowhere = { ...request, position: { chapter: 'history', page: 9 } }
    expect(await deps().create(nowhere)).toEqual({ ok: false, problem: 'invalid' })
    expect(await deps().create({ ...request, book: 'emma' })).toEqual({ ok: false, problem: 'invalid' })
    expect(queued()).toEqual([])
  })

  it('queues a recolour or note and answers the highlight changed', async () => {
    const highlights = deps()
    const result = await highlights.update('a', { note: 'Mine.' })
    expect(result).toEqual({ ok: true, value: { ...saved('a'), note: 'Mine.', updatedAt: new Date(AT).toISOString() } })
    expect(queued()).toEqual([{ kind: 'highlight-update', id: 'a', book: BOOK, change: { note: 'Mine.' }, at: AT }])
    expect(await highlights.update('gone', { color: 'pink' })).toEqual({ ok: false, problem: 'not_found' })
  })

  it('queues new tags and answers the highlight with them, so the list keeps them', async () => {
    const highlights = deps()
    const result = await highlights.update('a', { tags: ['stoicism'] })
    expect(result).toEqual({
      ok: true,
      value: { ...saved('a'), tags: ['stoicism'], updatedAt: new Date(AT).toISOString() },
    })
    expect(queued()).toEqual([
      { kind: 'highlight-update', id: 'a', book: BOOK, change: { tags: ['stoicism'] }, at: AT },
    ])
  })

  it('queues a delete', async () => {
    expect(await deps().remove('a')).toEqual({ ok: true, value: true })
    expect(queued()).toEqual([{ kind: 'highlight-delete', id: 'a', book: BOOK, at: AT }])
  })

  it('says the queue is full in place of the list’s own words, once', async () => {
    const full = { ...context, queue: { ...context.queue, add: () => 'full' as const } }
    const toast = vi.fn()
    const highlights = offlineHighlightDeps(BOOK, 'ada', toast, full)
    expect(await highlights.create(request)).toEqual({ ok: false, problem: 'failed' })
    highlights.toast('Couldn’t save that. Try again.')
    highlights.toast('Highlight deleted')
    expect(toast.mock.calls).toEqual([[QUEUE_FULL], ['Highlight deleted']])
    expect(await highlights.update('a', { color: 'pink' })).toEqual({ ok: false, problem: 'failed' })
    expect(await highlights.remove('a')).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('offlineBookmarkDeps', () => {
  const deps = () => offlineBookmarkDeps(BOOK, 'ada', vi.fn(), context)

  it('loads the snapshot with the queue laid over it, and nothing for another account', async () => {
    const bookmarks = deps()
    await bookmarks.create({ book: BOOK, position: { chapter: 'self-reliance', page: 1 } })
    const answer = await bookmarks.load(BOOK)
    expect(answer.state === 'ready' && answer.bookmarks.map((b) => b.id)).toEqual(['b1', `offline-${ID}`])
    expect(await offlineBookmarkDeps(BOOK, 'bea', vi.fn(), context).load(BOOK)).toEqual({ state: 'unavailable' })
  })

  it('queues a new bookmark under a key made here', async () => {
    const position = { chapter: 'self-reliance', page: 1 }
    const view = savedBookmark(`offline-${ID}`, 'self-reliance')
    expect(await deps().create({ book: BOOK, position })).toEqual({
      ok: true,
      value: { bookmark: view, created: true },
    })
    expect(queued()).toEqual([{ kind: 'bookmark-create', key: `offline-${ID}`, book: BOOK, position, view, at: AT }])
    expect(await deps().create({ book: BOOK, position: { chapter: 'nowhere', page: 1 } })).toEqual({
      ok: false,
      problem: 'invalid',
    })
  })

  it('queues a removal with the bookmark’s page, and bookmarking the page again brings the same one back', async () => {
    const bookmarks = deps()
    expect(await bookmarks.remove('b1')).toEqual({ ok: true, value: true })
    expect(queued()).toEqual([{ kind: 'bookmark-delete', id: 'b1', book: BOOK, page: '/read/essays/history', at: AT }])
    expect(await bookmarks.create({ book: BOOK, position: { chapter: 'history', page: 1 } })).toEqual({
      ok: true,
      value: { bookmark: savedBookmark('b1'), created: false },
    })
    expect(queued()).toEqual([])
  })

  it('says the queue is full in place of the list’s own words', async () => {
    const full = { ...context, queue: { ...context.queue, add: () => 'full' as const } }
    const toast = vi.fn()
    const bookmarks = offlineBookmarkDeps(BOOK, 'ada', toast, full)
    expect(await bookmarks.remove('b1')).toEqual({ ok: false, problem: 'failed' })
    bookmarks.toast('Couldn’t save that. Try again.')
    expect(toast).toHaveBeenCalledExactlyOnceWith(QUEUE_FULL)
    expect(await bookmarks.create({ book: BOOK, position: { chapter: 'history', page: 1 } })).toEqual({
      ok: false,
      problem: 'failed',
    })
  })
})

describe('the offline deps with this browser’s own context', () => {
  it('read this browser’s caches, which Node lacks, so load nothing and place nothing', async () => {
    const highlights = offlineHighlightDeps(BOOK, 'ada', vi.fn())
    expect(await highlights.load(BOOK)).toEqual({ state: 'unavailable' })
    expect(await highlights.create(request)).toEqual({ ok: false, problem: 'invalid' })
    const bookmarks = offlineBookmarkDeps(BOOK, 'ada', vi.fn())
    expect(await bookmarks.create({ book: BOOK, position: request.position })).toEqual({
      ok: false,
      problem: 'invalid',
    })
  })
})
