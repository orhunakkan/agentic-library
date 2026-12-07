import { describe, expect, it, vi } from 'vitest'
import { type ShelfDeps, ShelfStore, statusOf } from '~/client/features/shelves/shelf-store'
import type { ShelfProblem, ShelfResult } from '~/client/features/shelves/shelves-client'
import type { ShelfView, ShelvesState } from '~/shared/shelves/contract'

const shelf = (id: string, name: string, books: string[] = []): ShelfView => ({ id, name, books, rules: null })
const ok = <T>(value: T): ShelfResult<T> => ({ ok: true, value })
const no = (problem: ShelfProblem): ShelfResult<never> => ({ ok: false, problem })

function setup(initial?: ShelfView[]) {
  const deps = {
    load: vi.fn<ShelfDeps['load']>(),
    createShelf: vi.fn<ShelfDeps['createShelf']>(),
    renameShelf: vi.fn<ShelfDeps['renameShelf']>(),
    deleteShelf: vi.fn<ShelfDeps['deleteShelf']>(),
    setShelfBook: vi.fn<ShelfDeps['setShelfBook']>(),
    createSmartShelf: vi.fn<ShelfDeps['createSmartShelf']>(),
    setShelfRules: vi.fn<ShelfDeps['setShelfRules']>(),
    changed: vi.fn(),
  }
  const store = new ShelfStore(deps, initial)
  const shelves = () => store.getSnapshot().items.map(({ key: _, pending: __, ...s }) => s)
  const status = () => statusOf(store.getSnapshot().state)
  return { store, deps, changed: deps.changed, shelves, status }
}

describe('ShelfStore', () => {
  it('starts loading without an initial list, ready with one, and tells subscribers of changes', () => {
    expect(setup().status()).toBe('loading')
    const { store, shelves, status } = setup([shelf('a', 'A')])
    expect(status()).toBe('ready')
    expect(shelves()).toEqual([shelf('a', 'A')])
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    store.loaded([shelf('b', 'B')])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(shelves()).toEqual([shelf('b', 'B')])
    unsubscribe()
    store.loaded([])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('keeps the same snapshot until something changes', () => {
    const { store } = setup([])
    expect(store.getSnapshot()).toBe(store.getSnapshot())
  })

  it('loads the list, and says unavailable when it can’t or the reader is signed out', async () => {
    const ready = setup()
    ready.deps.load.mockResolvedValue({ state: 'ready', shelves: [shelf('a', 'A')] })
    ready.store.start({ signedIn: true })
    await vi.waitFor(() => expect(ready.status()).toBe('ready'))
    expect(ready.shelves()).toEqual([shelf('a', 'A')])

    for (const answer of [{ state: 'unavailable' }, { state: 'signed_out' }] as const) {
      const down = setup()
      down.deps.load.mockResolvedValue(answer)
      down.store.start({ signedIn: true })
      await vi.waitFor(() => expect(down.status()).toBe('unavailable'))
    }

    const thrown = setup()
    thrown.deps.load.mockRejectedValue(new Error('offline'))
    thrown.store.start({ signedIn: true })
    await vi.waitFor(() => expect(thrown.status()).toBe('unavailable'))
  })

  it('shows a new shelf at once under a temporary key, then as the server’s', async () => {
    const { store, deps, changed, shelves } = setup([shelf('c', 'Cherry')])
    const answer = Promise.withResolvers<ShelfResult<ShelfView>>()
    deps.createShelf.mockReturnValue(answer.promise)
    const done = store.create('Banana', 'book')
    expect(deps.createShelf).toHaveBeenCalledWith('Banana', 'book')
    expect(shelves().map((s) => s.name)).toEqual(['Banana', 'Cherry'])
    expect(store.getSnapshot().items[0]).toMatchObject({ key: 'new-1', pending: true })
    answer.resolve(ok(shelf('b', 'Banana', ['book'])))
    expect(await done).toBeNull()
    expect(shelves()).toEqual([shelf('b', 'Banana', ['book']), shelf('c', 'Cherry')])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('shows a new smart shelf at once, with its rules and no books, and answers its id once kept', async () => {
    const { store, deps, changed, shelves } = setup([shelf('c', 'Cherry')])
    const answer = Promise.withResolvers<ShelfResult<ShelfView>>()
    deps.createSmartShelf.mockReturnValue(answer.promise)
    const done = store.createSmart('Done', { statuses: ['finished'] })
    expect(deps.createSmartShelf).toHaveBeenCalledWith('Done', { statuses: ['finished'] })
    expect(deps.createShelf).not.toHaveBeenCalled()
    expect(shelves()).toEqual([
      shelf('c', 'Cherry'),
      { id: 'new-1', name: 'Done', books: [], rules: { statuses: ['finished'] } },
    ])
    answer.resolve(ok({ id: 'd', name: 'Done', books: [], rules: { statuses: ['finished'] } }))
    expect(await done).toEqual({ id: 'd' })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('takes a refused smart shelf back out, and says why', async () => {
    const { store, deps, shelves } = setup([shelf('c', 'Cherry')])
    deps.createSmartShelf.mockResolvedValue(no('limit_shelves'))
    expect(await store.createSmart('Done', { audio: true })).toEqual({ problem: 'limit_shelves' })
    expect(shelves()).toEqual([shelf('c', 'Cherry')])
  })

  it('changes a smart shelf’s rules at once, and puts the old ones back when refused', async () => {
    const done: ShelfView = { id: 'd', name: 'Done', books: [], rules: { statuses: ['finished'] } }
    const { store, deps, changed, shelves } = setup([done])
    const answer = Promise.withResolvers<ShelfResult<ShelfView>>()
    deps.setShelfRules.mockReturnValue(answer.promise)
    const kept = store.setRules('d', { audio: true })
    expect(shelves()).toEqual([{ ...done, rules: { audio: true } }])
    await vi.waitFor(() => expect(deps.setShelfRules).toHaveBeenCalledWith('d', { audio: true }))
    answer.resolve(ok({ ...done, rules: { audio: true } }))
    expect(await kept).toBeNull()
    expect(changed).toHaveBeenCalledTimes(1)

    deps.setShelfRules.mockResolvedValue(no('invalid'))
    expect(await store.setRules('d', { rating: 'unrated' })).toBe('invalid')
    expect(shelves()).toEqual([{ ...done, rules: { audio: true } }])
  })

  it('takes a refused new shelf back out', async () => {
    const { store, deps, changed, shelves } = setup([])
    deps.createShelf.mockResolvedValue(no('limit_shelves'))
    expect(await store.create('Banana', 'book')).toBe('limit_shelves')
    expect(shelves()).toEqual([])
    expect(changed).not.toHaveBeenCalled()
  })

  it('shows a new shelf once when its create finishes while a reload is on its way', async () => {
    const { store, deps, shelves } = setup()
    const reload = Promise.withResolvers<ShelvesState>()
    deps.load.mockReturnValue(reload.promise)
    store.start({ signedIn: true })
    deps.createShelf.mockResolvedValue(ok(shelf('b', 'Banana', ['book'])))
    expect(await store.create('Banana', 'book')).toBeNull()
    reload.resolve({ state: 'ready', shelves: [shelf('a', 'Apple'), shelf('b', 'Banana', ['book'])] })
    await vi.waitFor(() => expect(store.getSnapshot().state).toBe('ready'))
    expect(shelves()).toEqual([shelf('a', 'Apple'), shelf('b', 'Banana', ['book'])])
  })

  it('keeps a new shelf the page’s list doesn’t have yet, and shows it once when it does', async () => {
    const { store, deps, shelves } = setup([shelf('a', 'Apple')])
    const answer = Promise.withResolvers<ShelfResult<ShelfView>>()
    deps.createShelf.mockReturnValue(answer.promise)
    const done = store.create('Banana', 'book')
    store.loaded([shelf('a', 'Apple')])
    expect(shelves().map((s) => s.name)).toEqual(['Apple', 'Banana'])
    answer.resolve(ok(shelf('b', 'Banana', ['book'])))
    await done
    store.loaded([shelf('a', 'Apple')])
    expect(shelves()).toEqual([shelf('a', 'Apple'), shelf('b', 'Banana', ['book'])])
    store.loaded([shelf('a', 'Apple'), shelf('b', 'Banana', ['book'])])
    expect(shelves()).toEqual([shelf('a', 'Apple'), shelf('b', 'Banana', ['book'])])
  })

  it('ticks at once, and unticks when the server refuses', async () => {
    const { store, deps, changed, shelves } = setup([shelf('a', 'A', ['x'])])
    const answer = Promise.withResolvers<ShelfResult<ShelfView>>()
    deps.setShelfBook.mockReturnValue(answer.promise)
    const done = store.toggle('a', 'y', true)
    expect(shelves()[0]?.books).toEqual(['y', 'x'])
    answer.resolve(ok(shelf('a', 'A', ['y', 'x'])))
    expect(await done).toBeNull()
    expect(deps.setShelfBook).toHaveBeenCalledWith('a', 'y', true)
    expect(changed).toHaveBeenCalledTimes(1)

    deps.setShelfBook.mockResolvedValue(no('limit_books'))
    expect(await store.toggle('a', 'z', true)).toBe('limit_books')
    expect(shelves()[0]?.books).toEqual(['y', 'x'])
    deps.setShelfBook.mockResolvedValue(no('offline'))
    expect(await store.toggle('a', 'x', false)).toBe('offline')
    expect(shelves()[0]?.books).toEqual(['y', 'x'])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('drops a shelf the server no longer has', async () => {
    const { store, deps, shelves } = setup([shelf('a', 'A'), shelf('b', 'B')])
    deps.setShelfBook.mockResolvedValue(no('not_found'))
    expect(await store.toggle('a', 'x', true)).toBe('not_found')
    expect(shelves()).toEqual([shelf('b', 'B')])
    deps.renameShelf.mockResolvedValue(no('not_found'))
    expect(await store.rename('b', 'C')).toBe('not_found')
    expect(shelves()).toEqual([])
  })

  it('renames at once, takes the server’s name, and puts the old one back when refused', async () => {
    const { store, deps, changed, shelves } = setup([shelf('a', 'Apple'), shelf('b', 'Banana')])
    deps.renameShelf.mockResolvedValue(ok(shelf('a', 'Cherry')))
    const done = store.rename('a', 'Cherry')
    expect(shelves().map((s) => s.name)).toEqual(['Banana', 'Cherry'])
    expect(await done).toBeNull()
    expect(changed).toHaveBeenCalledTimes(1)

    deps.renameShelf.mockResolvedValue(no('duplicate'))
    expect(await store.rename('a', 'Banana')).toBe('duplicate')
    expect(shelves().map((s) => s.name)).toEqual(['Banana', 'Cherry'])
    expect(await store.rename('missing', 'X')).toBe('not_found')
    expect(deps.renameShelf).toHaveBeenCalledTimes(2)
  })

  it('deletes once the server has, counts one already gone as deleted, and keeps it when it fails', async () => {
    const { store, deps, changed, shelves } = setup([shelf('a', 'A'), shelf('b', 'B'), shelf('c', 'C')])
    deps.deleteShelf.mockResolvedValue(no('failed'))
    expect(await store.removeShelf('a')).toBe('failed')
    expect(shelves()).toHaveLength(3)
    const answer = Promise.withResolvers<ShelfResult<true>>()
    deps.deleteShelf.mockReturnValue(answer.promise)
    const done = store.removeShelf('a')
    expect(shelves()).toHaveLength(3)
    answer.resolve(ok(true))
    expect(await done).toBeNull()
    deps.deleteShelf.mockResolvedValue(no('not_found'))
    expect(await store.removeShelf('b')).toBeNull()
    expect(shelves()).toEqual([shelf('c', 'C')])
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
