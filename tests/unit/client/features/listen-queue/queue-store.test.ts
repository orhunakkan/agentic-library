import { describe, expect, it, vi } from 'vitest'
import type { QueueResult } from '~/client/features/listen-queue/queue-client'
import { ListenQueueStore, type QueueDeps } from '~/client/features/listen-queue/queue-store'
import type { QueueChange, QueueItem, QueueState } from '~/shared/listen-queue/contract'

const item = (book: string, kind: QueueItem['kind'] = 'book'): QueueItem => ({
  book,
  title: `Title of ${book}`,
  author: 'Ada',
  kind,
  href: `/library/s/${book}`,
})

const EMMA = item('emma')
const WALDEN = item('walden')
const ESSAY = item('essay', 'article')

/** A fake server holding a queue, answering each change as the endpoint would. */
function fakeServer(start: QueueItem[] = []) {
  let items = [...start]
  const known = new Map([EMMA, WALDEN, ESSAY].map((i) => [i.book, i]))
  const changes: QueueChange[] = []
  let refuse: QueueResult | null = null
  const change = vi.fn(async (next: QueueChange): Promise<QueueResult> => {
    changes.push(next)
    if (refuse) return refuse
    if (next.intent === 'add') {
      const added = next.books.flatMap((b) => (items.some((i) => i.book === b) ? [] : [known.get(b) ?? item(b)]))
      items = next.at === 'next' ? [...added, ...items] : [...items, ...added]
    } else if (next.intent === 'add-shelf')
      items = [...items, WALDEN, ESSAY].filter((i, n, all) => all.indexOf(i) === n)
    else if (next.intent === 'remove') items = items.filter((i) => i.book !== next.book)
    else if (next.intent === 'order')
      items = [
        ...next.books.flatMap((b) => items.filter((i) => i.book === b)),
        ...items.filter((i) => !next.books.includes(i.book)),
      ]
    else items = []
    return { ok: true, value: [...items] }
  })
  return {
    change,
    changes,
    load: vi.fn(async (): Promise<QueueState> => ({ state: 'ready', items: [...items] })),
    refuseWith: (result: QueueResult | null) => {
      refuse = result
    },
    items: () => items,
  }
}

function setup(start: QueueItem[] = [], deps: Partial<QueueDeps> = {}) {
  const server = fakeServer(start)
  const toast = vi.fn()
  const store = new ListenQueueStore({ load: server.load, change: server.change, toast, ...deps })
  return { server, toast, store, books: () => store.getSnapshot().items.map((i) => i.book) }
}

describe('loading', () => {
  it('starts loading, then holds the server’s queue once signed in', async () => {
    const { store, books } = setup([EMMA, WALDEN])
    expect(store.getSnapshot().state).toBe('loading')
    await store.start(true)
    expect(store.getSnapshot()).toMatchObject({ state: 'ready' })
    expect(books()).toEqual(['emma', 'walden'])
    expect(store.has('emma')).toBe(true)
    expect(store.has('essay')).toBe(false)
  })

  it('is signed out, with nothing queued and nothing loaded, when no one is signed in', async () => {
    const { store, server } = setup([EMMA])
    await store.start(false)
    expect(store.getSnapshot()).toEqual({ state: 'signed_out', items: [] })
    expect(server.load).not.toHaveBeenCalled()
  })

  it('is unavailable when the queue can’t be read, and loads only once for each sign-in', async () => {
    const load = vi.fn(async (): Promise<QueueState> => ({ state: 'unavailable' }))
    const { store } = setup([], { load })
    await store.start(true)
    await store.start(true)
    expect(store.getSnapshot().state).toBe('unavailable')
    expect(load).toHaveBeenCalledOnce()
  })

  it('keeps what it holds when a reload fails, and tells subscribers of each change', async () => {
    const { store, books, server } = setup([EMMA])
    const heard = vi.fn()
    store.subscribe(heard)
    await store.start(true)
    server.load.mockRejectedValueOnce(new Error('offline'))
    await store.load()
    expect([store.getSnapshot().state, books()]).toEqual(['ready', ['emma']])
    expect(heard).toHaveBeenCalled()
  })
})

describe('reloading', () => {
  it('shares a read already on its way, so many buttons coming back to the tab read the queue once', async () => {
    const { store, server } = setup([EMMA])
    await store.start(true)
    await Promise.all([store.load(), store.load(), store.load()])
    expect(server.load).toHaveBeenCalledTimes(2)
  })
})

describe('changes', () => {
  it('adds a book at the end or next, applying the server’s answer', async () => {
    const { store, books, server } = setup([EMMA])
    await store.start(true)
    expect(await store.add('walden')).toBe(true)
    expect(await store.add('essay', 'next')).toBe(true)
    expect(books()).toEqual(['essay', 'emma', 'walden'])
    expect(server.changes.slice(0, 1)).toEqual([{ intent: 'add', books: ['walden'], at: 'end' }])
  })

  it('adds a shelf and says how many books it added', async () => {
    const { store, books, toast } = setup([EMMA, ESSAY])
    await store.start(true)
    await store.addShelf('6f1c0000-0000-4000-8000-0000000000aa')
    expect(books()).toEqual(['emma', 'essay', 'walden'])
    expect(toast).toHaveBeenLastCalledWith('Added 1 book to your queue')
    await store.addShelf('6f1c0000-0000-4000-8000-0000000000aa')
    expect(toast).toHaveBeenLastCalledWith('Everything on this shelf is already in your queue')
  })

  it('says how many books a bigger shelf added', async () => {
    const { store, toast } = setup()
    await store.start(true)
    await store.addShelf('6f1c0000-0000-4000-8000-0000000000aa')
    expect(toast).toHaveBeenLastCalledWith('Added 2 books to your queue')
  })

  it('removes and reorders at once, before the server answers, and clears', async () => {
    const { store, books, server } = setup([EMMA, WALDEN, ESSAY])
    await store.start(true)
    const removing = store.remove('walden')
    expect(books()).toEqual(['emma', 'essay'])
    await removing
    const ordering = store.order(['essay', 'emma'])
    expect(books()).toEqual(['essay', 'emma'])
    await ordering
    expect(server.items().map((i) => i.book)).toEqual(['essay', 'emma'])
    await store.clear()
    expect(books()).toEqual([])
  })

  it('sends one change at a time, in order, so answers can’t land out of turn', async () => {
    const { store, books, server } = setup([EMMA])
    await store.start(true)
    let release = () => {}
    const slow = new Promise<void>((resolve) => {
      release = resolve
    })
    const answer = server.change.getMockImplementation()
    server.change.mockImplementationOnce(async (change) => {
      await slow
      return (answer as NonNullable<typeof answer>)(change)
    })
    const first = store.add('walden')
    const second = store.remove('emma')
    await Promise.resolve()
    expect(server.change).toHaveBeenCalledOnce()
    release()
    await Promise.all([first, second])
    expect(server.changes.map((c) => c.intent)).toEqual(['add', 'remove'])
    expect(books()).toEqual(['walden'])
  })

  it('puts the queue back and says why when the server refuses a change', async () => {
    const { store, books, server, toast } = setup([EMMA, WALDEN])
    await store.start(true)
    server.refuseWith({ ok: false, problem: 'failed' })
    expect(await store.remove('emma')).toBe(false)
    expect(books()).toEqual(['emma', 'walden'])
    expect(toast).toHaveBeenLastCalledWith('Couldn’t change your queue. Try again.')
    server.refuseWith({ ok: false, problem: 'full' })
    expect(await store.add('essay')).toBe(false)
    expect(toast).toHaveBeenLastCalledWith('Your queue is full (200)')
    expect(books()).toEqual(['emma', 'walden'])
  })

  it('removes quietly when asked, putting the book back without a word if refused', async () => {
    const { store, books, server, toast } = setup([EMMA, WALDEN])
    await store.start(true)
    server.refuseWith({ ok: false, problem: 'offline' })
    expect(await store.remove('emma', { quiet: true })).toBe(false)
    expect(books()).toEqual(['emma', 'walden'])
    expect(toast).not.toHaveBeenCalled()
  })

  it('names each refusal', async () => {
    const { store, server, toast } = setup()
    await store.start(true)
    const said: Record<string, string> = {}
    for (const problem of ['signed_out', 'not_found', 'invalid', 'offline'] as const) {
      server.refuseWith({ ok: false, problem })
      await store.add('emma')
      said[problem] = toast.mock.lastCall?.[0]
    }
    expect(said).toEqual({
      signed_out: 'You’ve been signed out. Sign in to keep a queue.',
      not_found: 'That can’t be queued: it may have been removed, or be an audiobook.',
      invalid: 'Couldn’t change your queue. Try again.',
      offline: 'You’re offline. Try again when you’re back online.',
    })
  })

  it('changes nothing while signed out', async () => {
    const { store, server } = setup()
    await store.start(false)
    expect(await store.add('emma')).toBe(false)
    expect(await store.takeNext()).toBeNull()
    expect(server.change).not.toHaveBeenCalled()
  })
})

describe('takeNext', () => {
  it('answers the first item and takes it off the queue, here and on the server', async () => {
    const { store, books, server } = setup([EMMA, WALDEN])
    await store.start(true)
    expect(await store.takeNext()).toEqual(EMMA)
    expect(books()).toEqual(['walden'])
    expect(server.changes).toEqual([{ intent: 'remove', book: 'emma' }])
  })

  it('waits for the queue to load first', async () => {
    const { store } = setup([WALDEN])
    const started = store.start(true)
    const next = store.takeNext()
    await started
    expect(await next).toEqual(WALDEN)
  })

  it('still answers the item when its removal fails, leaving it queued for the reader to remove', async () => {
    const { store, books, server, toast } = setup([EMMA, WALDEN])
    await store.start(true)
    server.refuseWith({ ok: false, problem: 'offline' })
    expect(await store.takeNext()).toEqual(EMMA)
    expect(books()).toEqual(['emma', 'walden'])
    expect(toast).not.toHaveBeenCalled()
  })

  it('answers null for an empty queue', async () => {
    const { store, server } = setup()
    await store.start(true)
    expect(await store.takeNext()).toBeNull()
    expect(server.change).not.toHaveBeenCalled()
  })
})

describe('signing out', () => {
  it('drops a read that answers after the reader signed out', async () => {
    let answer: (state: QueueState) => void = () => {}
    const load = vi.fn(
      () =>
        new Promise<QueueState>((resolve) => {
          answer = resolve
        }),
    )
    const { store } = setup([], { load })
    const started = store.start(true)
    await store.start(false)
    answer({ state: 'ready', items: [EMMA] })
    await started
    expect(store.getSnapshot()).toEqual({ state: 'signed_out', items: [] })
  })

  it('forgets the queue, and loads it again on the next sign-in', async () => {
    const { store, books, server } = setup([EMMA])
    await store.start(true)
    await store.start(false)
    expect(store.getSnapshot()).toEqual({ state: 'signed_out', items: [] })
    await store.start(true)
    expect(books()).toEqual(['emma'])
    expect(server.load).toHaveBeenCalledTimes(2)
  })
})
