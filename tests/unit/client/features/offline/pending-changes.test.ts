import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  announcePendingSent,
  createPendingChanges,
  MAX_PENDING_CHANGES,
  onPendingSent,
  PENDING_KEY,
  type PendingChange,
  type PendingSenders,
} from '~/client/features/offline/pending-changes'
import { RETRY_MS } from '~/client/features/sync/outbox'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { HighlightView } from '~/shared/highlights/group'
import type { HighlightStyle } from '~/shared/highlights/styles'
import { memoryStorage } from '../../../../fixtures/cache-storage'

const BOOK = 'pride-and-prejudice'
const ID = '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b'
const OTHER_ID = '1c7a4d2f-3b5e-4f90-8b2c-4d6e8f0a2b3c'
const PAGE = '/read/pride-and-prejudice/chapter-6/2'

const highlightView = (id = ID, over: Partial<HighlightView> = {}): HighlightView => ({
  id,
  color: 'yellow',
  style: 'fill',
  note: null,
  tags: [],
  text: 'a passage',
  status: 'ok',
  place: {
    chapterIndex: 5,
    chapterTitle: 'Chapter 6',
    chapter: 'chapter-6',
    page: 2,
    pageHref: PAGE,
    href: `${PAGE}#highlight-${id}`,
    label: 'Ch. 6 · p. 2',
    position: 12,
    start: 10,
    end: 19,
  },
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...over,
})

const bookmarkView = (id: string, pageHref = PAGE): BookmarkView => ({
  id,
  status: 'ok',
  opening: 'It is a truth',
  place: {
    chapterIndex: 5,
    chapterTitle: 'Chapter 6',
    chapter: 'chapter-6',
    page: 2,
    pageHref,
    label: 'Ch. 6 · p. 2',
    position: 12,
  },
  createdAt: '2026-12-03T10:00:00.000Z',
})

const highlightCreate = (id = ID, at = 1, book = BOOK): Extract<PendingChange, { kind: 'highlight-create' }> => ({
  kind: 'highlight-create',
  id,
  book,
  request: {
    book,
    position: { chapter: 'chapter-6', page: 2 },
    start: 10,
    end: 19,
    text: 'a passage',
    color: 'yellow',
    note: null,
  },
  view: highlightView(id),
  at,
})

const highlightUpdate = (
  id: string,
  change: { color?: 'pink' | 'green'; style?: HighlightStyle; note?: string | null; tags?: string[] },
  at = 2,
) => ({ kind: 'highlight-update', id, book: BOOK, change, at }) as const satisfies PendingChange

const highlightDelete = (id: string, at = 3) => ({ kind: 'highlight-delete', id, book: BOOK, at }) as const

const bookmarkCreate = (key: string, at = 1, pageHref = PAGE): PendingChange => ({
  kind: 'bookmark-create',
  key,
  book: BOOK,
  position: { chapter: 'chapter-6', page: 2 },
  view: bookmarkView(key, pageHref),
  at,
})

const bookmarkDelete = (id: string, at = 2, page: string | null = PAGE): PendingChange => ({
  kind: 'bookmark-delete',
  id,
  book: BOOK,
  page,
  at,
})

function senders(over: Partial<PendingSenders> = {}): PendingSenders {
  return {
    createHighlight: vi.fn(async (request) => ({ ok: true, value: highlightView(request.id) }) as const),
    updateHighlight: vi.fn(async (id) => ({ ok: true, value: highlightView(id) }) as const),
    deleteHighlight: vi.fn(async () => ({ ok: true, value: true }) as const),
    createBookmark: vi.fn(
      async () => ({ ok: true, value: { bookmark: bookmarkView('server-bookmark'), created: true } }) as const,
    ),
    deleteBookmark: vi.fn(async () => ({ ok: true, value: true }) as const),
    ...over,
  }
}

let storage: Storage
const queue = () => createPendingChanges(() => storage)
const stored = () => JSON.parse(storage.getItem(PENDING_KEY) ?? 'null')

beforeEach(() => {
  storage = memoryStorage()
})

describe('adding a change', () => {
  it('stores it for the account, in order, under offline-changes', () => {
    const changes = queue()
    expect(changes.add('ada', highlightCreate())).toBe('ok')
    expect(changes.add('ada', bookmarkCreate('key-1', 2))).toBe('ok')
    expect(stored()).toEqual({ v: 1, account: 'ada', changes: [highlightCreate(), bookmarkCreate('key-1', 2)] })
    expect(changes.count()).toBe(2)
    expect(changes.account()).toBe('ada')
  })

  it('folds an update of a highlight still queued for create into that create', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 5))
    changes.add('ada', highlightUpdate(ID, { note: 'Mine.' }, 6))
    const [only, ...rest] = stored().changes
    expect(rest).toEqual([])
    expect(only.request).toMatchObject({ color: 'pink', note: 'Mine.' })
    expect(only.view).toMatchObject({ color: 'pink', note: 'Mine.', updatedAt: new Date(6).toISOString() })
  })

  it('queues a change of tags', () => {
    const changes = queue()
    expect(changes.add('ada', highlightUpdate(ID, { tags: ['stoicism'] }, 2))).toBe('ok')
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 3))
    expect(stored().changes).toEqual([highlightUpdate(ID, { tags: ['stoicism'], color: 'pink' }, 3)])
    changes.add('ada', highlightUpdate(ID, { tags: [] }, 4))
    expect(stored().changes).toEqual([highlightUpdate(ID, { tags: [], color: 'pink' }, 4)])
  })

  it('folds tags given to a highlight still queued for create into its request and its view', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightUpdate(ID, { tags: ['stoicism', 'quotes'] }, 5))
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 6))
    const [only, ...rest] = stored().changes
    expect(rest).toEqual([])
    expect(only.request).toEqual({ ...highlightCreate().request, color: 'pink', tags: ['stoicism', 'quotes'] })
    expect(only.view).toMatchObject({ color: 'pink', tags: ['stoicism', 'quotes'] })
    changes.add('ada', highlightUpdate(ID, { tags: [] }, 7))
    expect(stored().changes[0].request.tags).toEqual([])
    expect(stored().changes[0].view.tags).toEqual([])
  })

  it('folds a style given to a highlight still queued for create into its request and its view', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightUpdate(ID, { style: 'underline' }, 5))
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 6))
    const [only, ...rest] = stored().changes
    expect(rest).toEqual([])
    expect(only.request).toEqual({ ...highlightCreate().request, color: 'pink', style: 'underline' })
    expect(only.view).toMatchObject({ color: 'pink', style: 'underline' })
  })

  it('leaves a queued create without a style when none is given', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightUpdate(ID, { note: 'Mine.' }, 5))
    expect(stored().changes[0].request).not.toHaveProperty('style')
    expect(stored().changes[0].view.style).toBe('fill')
  })

  it('leaves a queued create without tags when none are given', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightUpdate(ID, { note: 'Mine.' }, 5))
    expect(stored().changes[0].request).not.toHaveProperty('tags')
  })

  it('drops a highlight’s queued create when it is deleted, and sends nothing for it', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightCreate(OTHER_ID, 2))
    changes.add('ada', highlightDelete(ID))
    expect(stored().changes).toEqual([highlightCreate(OTHER_ID, 2)])
  })

  it('merges two updates of one highlight field by field, the later winning', () => {
    const changes = queue()
    changes.add('ada', highlightUpdate(ID, { color: 'pink', note: 'First.' }, 2))
    changes.add('ada', highlightUpdate(OTHER_ID, { color: 'green' }, 3))
    changes.add('ada', highlightUpdate(ID, { note: 'Second.' }, 4))
    expect(stored().changes).toEqual([
      highlightUpdate(ID, { color: 'pink', note: 'Second.' }, 4),
      highlightUpdate(OTHER_ID, { color: 'green' }, 3),
    ])
  })

  it('drops the queued updates of a highlight that is deleted, keeping the delete', () => {
    const changes = queue()
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 2))
    changes.add('ada', highlightDelete(ID, 3))
    expect(stored().changes).toEqual([highlightDelete(ID, 3)])
  })

  it('drops a bookmark’s queued create when it is deleted', () => {
    const changes = queue()
    changes.add('ada', bookmarkCreate('key-1'))
    expect(changes.add('ada', bookmarkDelete('key-1'))).toBe('ok')
    expect(changes.count()).toBe(0)
  })

  it('cancels a queued bookmark delete when the same page is bookmarked again, naming the bookmark kept', () => {
    const changes = queue()
    changes.add('ada', bookmarkDelete('server-1', 1))
    changes.add('ada', bookmarkDelete('server-2', 2, '/read/pride-and-prejudice/chapter-7'))
    expect(changes.add('ada', bookmarkCreate('key-1', 3))).toEqual({ restored: 'server-1' })
    expect(stored().changes).toEqual([bookmarkDelete('server-2', 2, '/read/pride-and-prejudice/chapter-7')])
  })

  it('answers full past the cap and keeps what it had, but still folds a change that adds nothing', () => {
    const changes = queue()
    for (let i = 0; i < MAX_PENDING_CHANGES; i++) {
      expect(changes.add('ada', bookmarkDelete(`server-${i}`, i, `/read/b/c-${i}`))).toBe('ok')
    }
    expect(changes.add('ada', highlightCreate())).toBe('full')
    expect(changes.count()).toBe(MAX_PENDING_CHANGES)
    expect(changes.add('ada', bookmarkCreate('key-1', 600, '/read/b/c-7'))).toEqual({ restored: 'server-7' })
    expect(changes.count()).toBe(MAX_PENDING_CHANGES - 1)
  })

  it('answers full when the browser refuses to store the queue', () => {
    const refusing = memoryStorage()
    refusing.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    storage = refusing
    expect(queue().add('ada', highlightCreate())).toBe('full')
  })

  it('starts again for another account, since the changes before were made as someone else', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('bea', bookmarkCreate('key-1'))
    expect(stored()).toEqual({ v: 1, account: 'bea', changes: [bookmarkCreate('key-1')] })
  })
})

describe('reading the queue back', () => {
  it('reads what another page stored, so a reload between adds keeps every change', () => {
    queue().add('ada', highlightCreate())
    const reloaded = queue()
    reloaded.add('ada', highlightUpdate(ID, { color: 'green' }, 4))
    expect(reloaded.count()).toBe(1)
    expect(stored().changes[0].request.color).toBe('green')
  })

  it('reads a bad stored value as empty', () => {
    for (const bad of [
      'not json',
      '[]',
      JSON.stringify({ v: 2, account: 'ada', changes: [] }),
      JSON.stringify({ v: 1, account: 5, changes: [] }),
      JSON.stringify({ v: 1, account: 'ada', changes: 'x' }),
    ]) {
      storage.setItem(PENDING_KEY, bad)
      expect(queue().count(), bad).toBe(0)
      expect(queue().account(), bad).toBeNull()
    }
  })

  it('leaves out stored changes of a shape it doesn’t know', () => {
    const good = highlightDelete(ID)
    storage.setItem(
      PENDING_KEY,
      JSON.stringify({
        v: 1,
        account: 'ada',
        changes: [
          good,
          { kind: 'highlight-rename', id: ID, book: BOOK, at: 1 },
          { ...highlightCreate(), view: { id: ID } },
          { ...highlightCreate(), request: { ...highlightCreate().request, color: 'purple' } },
          { ...highlightUpdate(ID, { color: 'pink' }), change: { color: 'purple' } },
          { ...highlightUpdate(ID, { note: 'x' }), change: { note: 5 } },
          { ...highlightUpdate(ID, { tags: [] }), change: { tags: ['two words'] } },
          { ...highlightUpdate(ID, { tags: [] }), change: { tags: 'stoicism' } },
          { ...highlightCreate(), request: { ...highlightCreate().request, tags: ['what?'] } },
          { ...highlightCreate(), view: { ...highlightView(), tags: [5] } },
          { ...highlightUpdate(ID, { style: 'fill' }), change: { style: 'wavy' } },
          { ...highlightCreate(), request: { ...highlightCreate().request, style: 'wavy' } },
          { ...highlightCreate(), view: { ...highlightView(), style: 'wavy' } },
          { ...bookmarkCreate('key-1'), position: { page: 0 } },
          { ...bookmarkCreate('key-1'), view: { ...bookmarkView('key-1'), place: 'x' } },
          { ...bookmarkDelete('server-1'), page: 5 },
          { ...highlightDelete(OTHER_ID), at: 'soon' },
          null,
        ],
      }),
    )
    expect(queue().count()).toBe(1)
  })

  it('reads a create queued before highlights had tags as one with none', () => {
    const { tags: _, ...older } = highlightView()
    storage.setItem(
      PENDING_KEY,
      JSON.stringify({ v: 1, account: 'ada', changes: [{ ...highlightCreate(), view: older }] }),
    )
    expect(queue().pendingFor(BOOK, 'ada').highlights.created).toEqual([highlightView()])
  })

  it('reads a create queued before highlights had styles as a fill', () => {
    const { style: _, ...older } = highlightView()
    storage.setItem(
      PENDING_KEY,
      JSON.stringify({ v: 1, account: 'ada', changes: [{ ...highlightCreate(), view: older }] }),
    )
    expect(queue().pendingFor(BOOK, 'ada').highlights.created).toEqual([highlightView()])
  })

  it('reads a change marked as on its way by a shape it doesn’t know as not marked', () => {
    storage.setItem(PENDING_KEY, JSON.stringify({ v: 1, account: 'ada', changes: [highlightCreate()], sending: 'x' }))
    const changes = queue()
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 5))
    expect(stored().changes).toHaveLength(1)
  })

  it('lays out one book’s pending views and ids for a snapshot, for the queue’s account only', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightCreate(OTHER_ID, 2, 'emma'))
    changes.add('ada', highlightUpdate('a-server-highlight', { color: 'green' }, 3))
    changes.add('ada', highlightDelete('gone-highlight', 4))
    changes.add('ada', bookmarkCreate('key-1', 5))
    changes.add('ada', bookmarkDelete('gone-bookmark', 6, '/read/pride-and-prejudice/chapter-9'))
    const pending = changes.pendingFor(BOOK, 'ada')
    expect(pending.highlights.created.map((h) => h.id)).toEqual([ID])
    expect(pending.highlights.changed).toEqual(new Map([['a-server-highlight', { color: 'green' }]]))
    expect(pending.highlights.deleted).toEqual(new Set(['gone-highlight']))
    expect(pending.bookmarks.created.map((b) => b.id)).toEqual(['key-1'])
    expect(pending.bookmarks.deleted).toEqual(new Set(['gone-bookmark']))
    expect(changes.pendingFor(BOOK, 'bea').highlights.created).toEqual([])
  })

  it('forgets every change', () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.forget()
    expect(storage.getItem(PENDING_KEY)).toBeNull()
    expect(changes.count()).toBe(0)
  })
})

describe('draining the queue', () => {
  it('sends each change oldest first with the existing clients, highlights with their ids', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightUpdate(OTHER_ID, { note: 'x' }, 2))
    changes.add('ada', highlightDelete('old-highlight', 3))
    changes.add('ada', bookmarkCreate('key-1', 4))
    changes.add('ada', bookmarkDelete('server-1', 5, '/read/pride-and-prejudice/chapter-9'))
    const send = senders()
    expect(await changes.drain('ada', send)).toEqual({ sent: 5, refused: [], left: 0, retryInMs: null, books: [BOOK] })
    const order = Object.entries(send)
      .map(([name, fn]) => ({ name, at: vi.mocked(fn).mock.invocationCallOrder[0] ?? 0 }))
      .sort((a, b) => a.at - b.at)
      .map(({ name }) => name)
    expect(order).toEqual(['createHighlight', 'updateHighlight', 'deleteHighlight', 'createBookmark', 'deleteBookmark'])
    expect(send.createHighlight).toHaveBeenCalledWith({ ...highlightCreate().request, id: ID })
    expect(send.updateHighlight).toHaveBeenCalledWith(OTHER_ID, { note: 'x' })
    expect(send.deleteHighlight).toHaveBeenCalledWith('old-highlight')
    expect(send.createBookmark).toHaveBeenCalledWith({ book: BOOK, position: { chapter: 'chapter-6', page: 2 } })
    expect(send.deleteBookmark).toHaveBeenCalledWith('server-1')
    expect(storage.getItem(PENDING_KEY)).toBeNull()
  })

  it('counts an update or delete the server can’t find as done', async () => {
    const changes = queue()
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }))
    changes.add('ada', highlightDelete(OTHER_ID))
    changes.add('ada', bookmarkDelete('server-1'))
    const gone = async () => ({ ok: false, problem: 'not_found' }) as const
    const send = senders({ updateHighlight: gone, deleteHighlight: gone, deleteBookmark: gone })
    expect(await changes.drain('ada', send)).toEqual({ sent: 3, refused: [], left: 0, retryInMs: null, books: [BOOK] })
  })

  it('drops and reports a change the server refuses: stale, over a cap, invalid, or its book gone', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate(ID, 1))
    changes.add('ada', highlightCreate(OTHER_ID, 2))
    changes.add('ada', bookmarkCreate('key-1', 3))
    changes.add('ada', bookmarkCreate('key-2', 4, '/read/pride-and-prejudice/chapter-9'))
    changes.add('ada', highlightCreate('2d8b5e3a-4c6f-4a01-9c3d-5e7f9a1b3c4d', 5))
    const create = vi
      .fn<PendingSenders['createHighlight']>()
      .mockResolvedValueOnce({ ok: false, problem: 'stale' })
      .mockResolvedValueOnce({ ok: false, problem: 'quota-book' })
      .mockResolvedValueOnce({ ok: false, problem: 'not_found' })
    const bookmark = vi
      .fn<PendingSenders['createBookmark']>()
      .mockResolvedValueOnce({ ok: false, problem: 'invalid' })
      .mockResolvedValueOnce({ ok: false, problem: 'quota-user' })
    const answer = await changes.drain('ada', senders({ createHighlight: create, createBookmark: bookmark }))
    expect(answer.sent).toBe(0)
    expect(answer.left).toBe(0)
    expect(answer.refused.map(({ change, problem }) => [change.kind, problem])).toEqual([
      ['highlight-create', 'stale'],
      ['highlight-create', 'quota-book'],
      ['bookmark-create', 'invalid'],
      ['bookmark-create', 'quota-user'],
      ['highlight-create', 'not_found'],
    ])
  })

  it('stops at a failure, keeps the rest, and backs off as the outbox does until a send works', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightDelete(OTHER_ID))
    const failing = senders({ createHighlight: async () => ({ ok: false, problem: 'failed' }) })
    for (const wait of [...RETRY_MS, RETRY_MS.at(-1)]) {
      expect(await changes.drain('ada', failing)).toEqual({ sent: 0, refused: [], left: 2, retryInMs: wait, books: [] })
    }
    expect(failing.deleteHighlight).not.toHaveBeenCalled()
    expect(await changes.drain('ada', senders())).toEqual({
      sent: 2,
      refused: [],
      left: 0,
      retryInMs: null,
      books: [BOOK],
    })
  })

  it('starts the back-off again after a send works', async () => {
    const changes = queue()
    changes.add('ada', highlightDelete(ID, 1))
    changes.add('ada', highlightDelete(OTHER_ID, 2))
    const failed = { ok: false, problem: 'failed' } as const
    await changes.drain('ada', senders({ deleteHighlight: async () => failed }))
    const remove = vi.fn<PendingSenders['deleteHighlight']>()
    remove.mockResolvedValueOnce({ ok: true, value: true }).mockResolvedValueOnce(failed)
    expect(await changes.drain('ada', senders({ deleteHighlight: remove }))).toMatchObject({
      sent: 1,
      left: 1,
      retryInMs: RETRY_MS[0],
    })
  })

  it('stops and keeps everything when the reader has been signed out', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightDelete(OTHER_ID))
    const send = senders({ createHighlight: async () => ({ ok: false, problem: 'signed_out' }) })
    expect(await changes.drain('ada', send)).toEqual({ sent: 0, refused: [], left: 2, retryInMs: null, books: [] })
    expect(changes.count()).toBe(2)
  })

  it('names each book a change was answered for once, in the order sent', async () => {
    const changes = queue()
    changes.add('ada', highlightDelete(ID, 1))
    changes.add('ada', { ...highlightDelete(OTHER_ID, 2), book: 'emma' })
    changes.add('ada', highlightDelete('third', 3))
    const remove = vi.fn<PendingSenders['deleteHighlight']>()
    remove.mockResolvedValueOnce({ ok: true, value: true }).mockResolvedValueOnce({ ok: false, problem: 'invalid' })
    remove.mockResolvedValueOnce({ ok: false, problem: 'failed' })
    expect(await changes.drain('ada', senders({ deleteHighlight: remove }))).toMatchObject({ books: [BOOK, 'emma'] })
  })

  it('never sends another account’s queue', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    const send = senders()
    expect(await changes.drain('bea', send)).toEqual({ sent: 0, refused: [], left: 1, retryInMs: null, books: [] })
    expect(send.createHighlight).not.toHaveBeenCalled()
    expect(changes.count()).toBe(1)
  })

  it('sends a delete of a bookmark made offline under the id the server gave it', async () => {
    const changes = queue()
    changes.add('ada', bookmarkCreate('key-1'))
    const answer = Promise.withResolvers<Awaited<ReturnType<PendingSenders['createBookmark']>>>()
    const send = senders({ createBookmark: vi.fn<PendingSenders['createBookmark']>(() => answer.promise) })
    const draining = changes.drain('ada', send)
    await vi.waitFor(() => expect(send.createBookmark).toHaveBeenCalled())
    expect(changes.add('ada', bookmarkDelete('key-1', 5))).toBe('ok')
    answer.resolve({ ok: true, value: { bookmark: bookmarkView('server-9'), created: true } })
    expect(await draining).toMatchObject({ sent: 2, left: 0 })
    expect(send.deleteBookmark).toHaveBeenCalledWith('server-9')
  })

  it('queues an update made while its highlight’s create is on its way after it, rather than into it', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    const answer = Promise.withResolvers<Awaited<ReturnType<PendingSenders['createHighlight']>>>()
    const send = senders({ createHighlight: vi.fn<PendingSenders['createHighlight']>(() => answer.promise) })
    const draining = changes.drain('ada', send)
    await vi.waitFor(() => expect(send.createHighlight).toHaveBeenCalled())
    changes.add('ada', highlightUpdate(ID, { color: 'pink' }, 5))
    answer.resolve({ ok: true, value: highlightView(ID) })
    expect(await draining).toMatchObject({ sent: 2, left: 0 })
    expect(send.updateHighlight).toHaveBeenCalledWith(ID, { color: 'pink' })
  })

  it('keeps a change another tab makes while a create is on its way out of that create, and sends it after', async () => {
    const draining = queue()
    const otherTab = queue()
    draining.add('ada', highlightCreate())
    const answer = Promise.withResolvers<Awaited<ReturnType<PendingSenders['createHighlight']>>>()
    const send = senders({ createHighlight: vi.fn<PendingSenders['createHighlight']>(() => answer.promise) })
    const sent = draining.drain('ada', send)
    await vi.waitFor(() => expect(send.createHighlight).toHaveBeenCalled())
    otherTab.add('ada', highlightUpdate(ID, { color: 'pink' }, 5))
    answer.resolve({ ok: true, value: highlightView(ID) })
    expect(await sent).toMatchObject({ sent: 2, left: 0 })
    expect(send.updateHighlight).toHaveBeenCalledWith(ID, { color: 'pink' })
  })

  it('keeps a delete another tab makes while a create is on its way, and sends it after', async () => {
    const draining = queue()
    const otherTab = queue()
    draining.add('ada', highlightCreate())
    const answer = Promise.withResolvers<Awaited<ReturnType<PendingSenders['createHighlight']>>>()
    const send = senders({ createHighlight: vi.fn<PendingSenders['createHighlight']>(() => answer.promise) })
    const sent = draining.drain('ada', send)
    await vi.waitFor(() => expect(send.createHighlight).toHaveBeenCalled())
    otherTab.add('ada', highlightDelete(ID, 5))
    answer.resolve({ ok: true, value: highlightView(ID) })
    expect(await sent).toMatchObject({ sent: 2, left: 0 })
    expect(send.deleteHighlight).toHaveBeenCalledWith(ID)
  })

  it('runs one drain at a time, so two calls never send a change twice', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    const send = senders()
    await Promise.all([changes.drain('ada', send), changes.drain('ada', send)])
    expect(send.createHighlight).toHaveBeenCalledTimes(1)
  })

  it('lets the next drain run after one whose sender threw, keeping the change', async () => {
    const changes = queue()
    changes.add('ada', highlightDelete(ID))
    const broken = senders({
      deleteHighlight: async () => {
        throw new TypeError('a bug')
      },
    })
    await expect(changes.drain('ada', broken)).rejects.toThrow('a bug')
    expect(changes.count()).toBe(1)
    expect(await changes.drain('ada', senders())).toMatchObject({ sent: 1, left: 0 })
  })

  it('stops when the queue is forgotten while a change is on its way', async () => {
    const changes = queue()
    changes.add('ada', highlightCreate())
    changes.add('ada', highlightDelete(OTHER_ID))
    const send = senders({
      createHighlight: async (request) => {
        changes.forget()
        return { ok: true, value: highlightView(request.id) }
      },
    })
    expect(await changes.drain('ada', send)).toMatchObject({ left: 0 })
    expect(send.deleteHighlight).not.toHaveBeenCalled()
  })
})

describe('onPendingSent', () => {
  it('tells each listener when changes have been sent, until it stops listening', () => {
    const first = vi.fn()
    const second = vi.fn()
    const stopFirst = onPendingSent(first)
    const stopSecond = onPendingSent(second)
    announcePendingSent()
    stopFirst()
    announcePendingSent()
    stopSecond()
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 2])
  })
})
