import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type KeeperView, SAVE_DELAY_MS, ThreadKeeper } from '~/client/features/ask/thread-keeper'
import { loadThread, saveThread, saveUnsaved, threadKey, unsavedThreads } from '~/client/features/ask/thread-store'
import type { ThreadsApi } from '~/client/features/ask/threads-client'
import { THREAD_BYTES_MAX, type Thread } from '~/shared/ask/thread'
import { memoryStorage } from '../../../../fixtures/cache-storage'

const BOOK = 'the-prophet'
const AT = '2026-12-08T10:00:00.000Z'

const threadOf = (...questions: string[]): Thread => ({
  v: 1,
  wholeBook: false,
  turns: questions.flatMap((question, i) => [
    { role: 'user' as const, text: question, citations: [], at: 10 + i * 2 },
    { role: 'assistant' as const, text: `About ${question}`, citations: [], at: 11 + i * 2 },
  ]),
})

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const failed = () => Promise.resolve({ ok: false as const, problem: 'failed' as const })

/** A fake account: the conversations it holds per id, and every call made to it. */
function fakeApi() {
  const kept = new Map<string, Thread>()
  const api = {
    list: vi.fn<ThreadsApi['list']>((_book: string) =>
      ok({
        keep: true,
        threads: [...kept]
          .reverse()
          .map(([id, thread]) => ({ id, title: 't', turns: thread.turns.length, updatedAt: AT })),
      }),
    ),
    open: vi.fn<ThreadsApi['open']>((_book: string, id: string) => {
      const thread = kept.get(id)
      return thread
        ? ok({ id, thread, updatedAt: AT })
        : Promise.resolve({ ok: false as const, problem: 'not_found' as const })
    }),
    save: vi.fn<ThreadsApi['save']>((_book: string, id: string, thread: Thread) => {
      kept.set(id, thread)
      return ok({ updatedAt: AT })
    }),
    remove: vi.fn<ThreadsApi['remove']>((_book: string, id: string) => ok({ deleted: kept.delete(id) ? 1 : 0 })),
    removeBook: vi.fn<ThreadsApi['removeBook']>((_book: string) => ok({ deleted: 0 })),
    setKeep: vi.fn<ThreadsApi['setKeep']>((keep: boolean, _deleteKept?: boolean) => ok({ keep, deleted: 0 })),
  }
  return { api, kept }
}

let storage: Storage
let ids: number
const newId = () => `id-${++ids}`

function keeperWith(api: ThreadsApi) {
  const views: KeeperView[] = []
  const keeper = new ThreadKeeper(BOOK, { storage, api, newId }, (view) => views.push(view))
  return { keeper, views }
}

/** A keeper that has moved into an account holding nothing yet, with the fake account behind it. */
async function inAccount() {
  const { api, kept } = fakeApi()
  const { keeper } = keeperWith(api)
  await keeper.keepInAccount()
  return { api, kept, keeper }
}

/** Holds the next save on its way until the returned function is called, which lets the account keep it. */
function holdNextSave({ api, kept }: ReturnType<typeof fakeApi>) {
  let release: () => void = () => {}
  api.save.mockImplementationOnce(
    (_book, id, thread) =>
      new Promise((resolve) => {
        release = () => {
          kept.set(id, thread)
          resolve({ ok: true, value: { updatedAt: AT } })
        }
      }),
  )
  return () => release()
}

beforeEach(() => {
  vi.useFakeTimers()
  storage = memoryStorage()
  ids = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('kept in this browser', () => {
  it('starts with this browser’s thread and saves each change to it, sending nothing', async () => {
    saveThread(storage, BOOK, threadOf('One?'))
    const { api } = fakeApi()
    const { keeper } = keeperWith(api)
    expect(keeper.view).toEqual({ thread: threadOf('One?'), id: null, keptIn: 'browser', unsaved: false })
    keeper.store(threadOf('One?', 'Two?'))
    expect(loadThread(storage, BOOK)).toEqual(threadOf('One?', 'Two?'))
    await vi.runAllTimersAsync()
    expect(await keeper.flush()).toBe(true)
    expect(api.save).not.toHaveBeenCalled()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('clears the thread, keeping the switches, as before', () => {
    const { keeper } = keeperWith(fakeApi().api)
    keeper.store({ ...threadOf('One?'), wholeBook: true })
    keeper.clear()
    expect(keeper.view.thread).toEqual({ v: 1, wholeBook: true, turns: [] })
    expect(loadThread(storage, BOOK)).toEqual({ v: 1, wholeBook: true, turns: [] })
    keeper.store({ v: 1, wholeBook: false, turns: [] })
    keeper.store(threadOf('One?'))
    keeper.clear()
    expect(storage.getItem(threadKey(BOOK))).toBeNull()
  })
})

describe('moving into the account', () => {
  it('brings this browser’s thread over under a new id, then removes the local copy', async () => {
    saveThread(storage, BOOK, threadOf('Mine?'))
    const { api, kept } = fakeApi()
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount()
    expect(api.save).toHaveBeenCalledWith(BOOK, 'id-1', threadOf('Mine?'), expect.any(AbortSignal))
    expect(kept.get('id-1')).toEqual(threadOf('Mine?'))
    expect(keeper.view).toEqual({ thread: threadOf('Mine?'), id: 'id-1', keptIn: 'account', unsaved: false })
    expect(storage.getItem(threadKey(BOOK))).toBeNull()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('keeps the local copy when bringing it over fails, and tries again on the next flush', async () => {
    saveThread(storage, BOOK, threadOf('Mine?'))
    const { api, kept } = fakeApi()
    api.save.mockImplementationOnce(failed)
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount()
    expect(keeper.view).toMatchObject({ id: 'id-1', keptIn: 'account', unsaved: true })
    expect(loadThread(storage, BOOK)).toEqual(threadOf('Mine?'))
    expect(await keeper.flush()).toBe(true)
    expect(kept.get('id-1')).toEqual(threadOf('Mine?'))
    expect(storage.getItem(threadKey(BOOK))).toBeNull()
    expect(keeper.view.unsaved).toBe(false)
  })

  it('opens the newest kept conversation when this browser has none, keeping the switches', async () => {
    saveThread(storage, BOOK, { v: 1, wholeBook: true, turns: [] })
    const { api, kept } = fakeApi()
    kept.set('older', threadOf('Older?'))
    kept.set('newest', threadOf('Newest?'))
    const { keeper, views } = keeperWith(api)
    await keeper.keepInAccount()
    expect(api.open).toHaveBeenCalledWith(BOOK, 'newest')
    expect(keeper.view).toEqual({ thread: threadOf('Newest?'), id: 'newest', keptIn: 'account', unsaved: false })
    expect(views[0]).toEqual({
      thread: { v: 1, wholeBook: true, turns: [] },
      id: 'id-1',
      keptIn: 'account',
      unsaved: false,
    })
    expect(api.save).not.toHaveBeenCalled()
  })

  it('starts an empty conversation under a new id when the account has none, saving nothing yet', async () => {
    const { api } = fakeApi()
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount()
    expect(keeper.view).toEqual({
      thread: { v: 1, wholeBook: false, turns: [] },
      id: 'id-1',
      keptIn: 'account',
      unsaved: false,
    })
    keeper.store({ v: 1, wholeBook: true, turns: [] })
    await vi.runAllTimersAsync()
    expect(api.save).not.toHaveBeenCalled()
  })

  it('leaves a conversation the reader started while the list was loading alone', async () => {
    const { api, kept } = fakeApi()
    kept.set('older', threadOf('Older?'))
    let listed: () => void = () => {}
    api.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          listed = () =>
            resolve({
              ok: true,
              value: { keep: true, threads: [{ id: 'older', title: 't', turns: 2, updatedAt: AT }] },
            })
        }),
    )
    const { keeper } = keeperWith(api)
    const moving = keeper.keepInAccount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.list).toHaveBeenCalled()
    keeper.store(threadOf('Asked meanwhile?'))
    listed()
    await moving
    expect(api.open).not.toHaveBeenCalled()
    expect(keeper.view).toMatchObject({ thread: threadOf('Asked meanwhile?'), id: 'id-1' })
  })
})

describe('saving to the account', () => {
  it('saves the whole thread SAVE_DELAY_MS after the last change, once', async () => {
    const { api, kept, keeper } = await inAccount()
    expect(SAVE_DELAY_MS).toBe(500)
    keeper.store(threadOf('One?'))
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100)
    keeper.store(threadOf('One?', 'Two?'))
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100)
    expect(api.save).not.toHaveBeenCalled()
    expect(keeper.view.unsaved).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(kept.get('id-1')).toEqual(threadOf('One?', 'Two?'))
    expect(keeper.view.unsaved).toBe(false)
    expect(storage.getItem(threadKey(BOOK))).toBeNull()
  })

  it('sends once when two flushes are asked for at the same moment', async () => {
    const { api, keeper } = await inAccount()
    keeper.store(threadOf('One?'))
    await Promise.all([keeper.flush(), keeper.flush()])
    expect(api.save).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed save unsaved, and tries again on the next change', async () => {
    const { api, kept, keeper } = await inAccount()
    api.save.mockImplementationOnce(failed)
    keeper.store(threadOf('One?'))
    await vi.runAllTimersAsync()
    expect(keeper.view.unsaved).toBe(true)
    expect(kept.size).toBe(0)
    keeper.store(threadOf('One?', 'Two?'))
    await vi.runAllTimersAsync()
    expect(kept.get('id-1')).toEqual(threadOf('One?', 'Two?'))
    expect(keeper.view.unsaved).toBe(false)
  })

  it('keeps a change made while a save is on its way unsaved, and saves it after', async () => {
    const { api, kept, keeper } = await inAccount()
    const release = holdNextSave({ api, kept })
    keeper.store(threadOf('One?'))
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    keeper.store(threadOf('One?', 'Two?'))
    release()
    await vi.runAllTimersAsync()
    expect(kept.get('id-1')).toEqual(threadOf('One?', 'Two?'))
    expect(keeper.view.unsaved).toBe(false)
  })

  it('starts a new conversation under a new id, saving the last one first and keeping the switches', async () => {
    const { api, kept, keeper } = await inAccount()
    keeper.store({ ...threadOf('One?'), wholeBook: true, tutor: true })
    await keeper.startNew()
    expect(kept.get('id-1')).toEqual({ ...threadOf('One?'), wholeBook: true, tutor: true })
    expect(keeper.view).toEqual({
      thread: { v: 1, wholeBook: true, tutor: true, turns: [] },
      id: 'id-2',
      keptIn: 'account',
      unsaved: false,
    })
    keeper.store({ ...threadOf('Two?'), wholeBook: true, tutor: true })
    await vi.runAllTimersAsync()
    expect(api.save).toHaveBeenLastCalledWith(
      BOOK,
      'id-2',
      { ...threadOf('Two?'), wholeBook: true, tutor: true },
      expect.any(AbortSignal),
    )
    expect(kept.size).toBe(2)
  })

  it('starts a new conversation on Clear, so the kept one is never overwritten', async () => {
    const { kept, keeper } = await inAccount()
    keeper.store(threadOf('One?'))
    keeper.clear()
    await vi.runAllTimersAsync()
    expect(keeper.view).toMatchObject({ id: 'id-2', thread: { turns: [] } })
    keeper.store(threadOf('Two?'))
    await vi.runAllTimersAsync()
    expect(kept.get('id-1')).toEqual(threadOf('One?'))
    expect(kept.get('id-2')).toEqual(threadOf('Two?'))
  })

  it('opens a past conversation, and answers false for one that is gone', async () => {
    const { kept, keeper } = await inAccount()
    kept.set('past', threadOf('Past?'))
    expect(await keeper.open('past')).toBe(true)
    expect(keeper.view).toEqual({ thread: threadOf('Past?'), id: 'past', keptIn: 'account', unsaved: false })
    expect(await keeper.open('gone')).toBe(false)
    expect(keeper.view.id).toBe('past')
  })

  it('deletes a conversation, starting a new one when it was the open one', async () => {
    const { kept, keeper } = await inAccount()
    kept.set('past', threadOf('Past?'))
    keeper.store(threadOf('Open?'))
    await vi.runAllTimersAsync()
    expect(await keeper.remove('past')).toBe(true)
    expect(keeper.view.id).toBe('id-1')
    expect(await keeper.remove('id-1')).toBe(true)
    expect(keeper.view).toEqual({
      thread: { v: 1, wholeBook: false, turns: [] },
      id: 'id-2',
      keptIn: 'account',
      unsaved: false,
    })
    expect(kept.size).toBe(0)
  })

  it('lists the book’s conversations after saving what is unsaved, so the open one is listed as it is', async () => {
    const { api, keeper } = await inAccount()
    expect(await keeper.list()).toEqual({ ok: true, value: { keep: true, threads: [] } })
    expect(api.list).toHaveBeenCalledWith(BOOK)
    keeper.store(threadOf('One?'))
    const listed = await keeper.list()
    expect(listed.ok && listed.value.threads.map((t) => t.id)).toEqual(['id-1'])
  })

  it('stops telling the hook of changes once closed, but still sends what is unsaved', async () => {
    const { kept, keeper } = await inAccount()
    const views: KeeperView[] = []
    const watched = new ThreadKeeper(BOOK, { storage, api: fakeApi().api, newId }, (view) => views.push(view))
    watched.close()
    watched.store(threadOf('Late?'))
    expect(views).toEqual([])
    keeper.store(threadOf('Last?'))
    keeper.close()
    await vi.runAllTimersAsync()
    expect(kept.get('id-1')).toEqual(threadOf('Last?'))
  })
})

describe('turning keeping on and off', () => {
  it('turns it on, then brings this browser’s thread in', async () => {
    saveThread(storage, BOOK, threadOf('Mine?'))
    const { api, kept } = fakeApi()
    const { keeper } = keeperWith(api)
    expect(await keeper.setKeep(true)).toBe(true)
    expect(api.setKeep).toHaveBeenCalledWith(true, false)
    await vi.runAllTimersAsync()
    expect(kept.get('id-1')).toEqual(threadOf('Mine?'))
    expect(keeper.view).toMatchObject({ keptIn: 'account', id: 'id-1' })
  })

  it('turns it off after saving what is unsaved, and goes back to this browser from the open conversation', async () => {
    const { api, kept } = fakeApi()
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount()
    keeper.store(threadOf('Open?'))
    expect(await keeper.setKeep(false)).toBe(true)
    expect(kept.get('id-1')).toEqual(threadOf('Open?'))
    expect(api.save.mock.invocationCallOrder[0]).toBeLessThan(api.setKeep.mock.invocationCallOrder[0] as number)
    expect(keeper.view).toEqual({ thread: threadOf('Open?'), id: null, keptIn: 'browser', unsaved: false })
    expect(loadThread(storage, BOOK)).toEqual(threadOf('Open?'))
  })

  it('turns it off and deletes what was kept without saving first, keeping the open conversation here', async () => {
    const { api } = fakeApi()
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount()
    keeper.store(threadOf('Open?'))
    expect(await keeper.setKeep(false, true)).toBe(true)
    expect(api.setKeep).toHaveBeenCalledWith(false, true)
    expect(api.save).not.toHaveBeenCalled()
    expect(loadThread(storage, BOOK)).toEqual(threadOf('Open?'))
  })

  it('changes nothing when the setting can’t be saved', async () => {
    const { api } = fakeApi()
    api.setKeep.mockImplementationOnce(failed)
    const { keeper } = keeperWith(api)
    expect(await keeper.setKeep(true)).toBe(false)
    expect(keeper.view.keptIn).toBe('browser')
  })
})

describe('nothing a reader asked is lost when a save doesn’t reach the account', () => {
  it('keeps an unsaved conversation in this browser until the account has it', async () => {
    const { api, keeper } = await inAccount()
    api.save.mockImplementationOnce(failed)
    keeper.store(threadOf('One?'))
    expect(unsavedThreads(storage, BOOK)).toEqual([{ id: 'id-1', thread: threadOf('One?') }])
    await vi.runAllTimersAsync()
    expect(unsavedThreads(storage, BOOK)).toHaveLength(1)
    await keeper.flush()
    expect(unsavedThreads(storage, BOOK)).toEqual([])
  })

  it('keeps the copy when New follows a failed save, and sends it the next time the book opens', async () => {
    const { api, kept, keeper } = await inAccount()
    api.save.mockImplementation(failed)
    keeper.store(threadOf('Lost?'))
    await keeper.startNew()
    expect(keeper.view.id).toBe('id-2')
    keeper.close()
    await vi.runAllTimersAsync()
    expect(kept.size).toBe(0)

    api.save.mockImplementation((_book, id, thread) => {
      kept.set(id, thread)
      return ok({ updatedAt: AT })
    })
    const { keeper: reopened } = keeperWith(api)
    await reopened.keepInAccount()
    expect(kept.get('id-1')).toEqual(threadOf('Lost?'))
    expect(unsavedThreads(storage, BOOK)).toEqual([])
    expect(reopened.view).toMatchObject({ id: 'id-1', thread: threadOf('Lost?') })
  })

  it('sends a copy left by a closed tab before its save, and drops one the account will never take', async () => {
    const { api, kept } = fakeApi()
    saveUnsaved(storage, BOOK, 'left', threadOf('Left?'))
    saveUnsaved(storage, BOOK, 'theirs', threadOf('Theirs?'))
    api.save.mockImplementation((_book, id, thread) => {
      if (id === 'theirs') return Promise.resolve({ ok: false as const, problem: 'taken' as const })
      kept.set(id, thread)
      return ok({ updatedAt: AT })
    })
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount()
    expect(kept.get('left')).toEqual(threadOf('Left?'))
    expect(unsavedThreads(storage, BOOK)).toEqual([])
  })

  it('sends the thread fitted to what the account takes', async () => {
    const { api, keeper } = await inAccount()
    const long = (i: number) => ({ role: 'assistant' as const, text: 'x'.repeat(60_000), citations: [], at: i })
    keeper.store({ v: 1, wholeBook: false, turns: Array.from({ length: 12 }, (_, i) => long(i)) })
    await vi.runAllTimersAsync()
    const sent = api.save.mock.calls.at(-1)?.[2]
    expect(new TextEncoder().encode(JSON.stringify(sent)).length).toBeLessThanOrEqual(THREAD_BYTES_MAX)
    expect(sent?.turns.length).toBeLessThan(12)
  })

  it('waits for a save on its way before turning off and deleting, and forgets every unsaved copy', async () => {
    const { api, kept, keeper } = await inAccount()
    saveUnsaved(storage, 'another-book', 'other', threadOf('Elsewhere?'))
    const release = holdNextSave({ api, kept })
    keeper.store(threadOf('One?'))
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    keeper.store(threadOf('One?', 'Two?'))
    const turningOff = keeper.setKeep(false, true)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.setKeep).not.toHaveBeenCalled()
    release()
    expect(await turningOff).toBe(true)
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.save.mock.invocationCallOrder[0]).toBeLessThan(api.setKeep.mock.invocationCallOrder[0] as number)
    await vi.runAllTimersAsync()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(unsavedThreads(storage, BOOK)).toEqual([])
    expect(unsavedThreads(storage, 'another-book')).toEqual([])
    expect(loadThread(storage, BOOK)).toEqual(threadOf('One?', 'Two?'))
  })

  it('waits for the open conversation’s save before deleting it, so the delete comes last', async () => {
    const { api, kept, keeper } = await inAccount()
    const release = holdNextSave({ api, kept })
    keeper.store(threadOf('One?'))
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    keeper.store(threadOf('One?', 'Two?'))
    const removing = keeper.remove('id-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(api.remove).not.toHaveBeenCalled()
    release()
    expect(await removing).toBe(true)
    await vi.runAllTimersAsync()
    expect(kept.has('id-1')).toBe(false)
    expect(unsavedThreads(storage, BOOK)).toEqual([])
    expect(keeper.view.id).toBe('id-2')
  })
})

describe('handing a conversation over to another keeper of the book', () => {
  it('sends what is unsaved first, then never writes again', async () => {
    const { api, kept, keeper } = await inAccount()
    keeper.store(threadOf('Why?'))
    await keeper.handOver()
    const id = keeper.view.id as string
    expect(kept.get(id)).toEqual(threadOf('Why?'))
    /** The next keeper goes on with the conversation, which this one must not put back as it was. */
    kept.set(id, threadOf('Why?', 'And then?'))
    api.save.mockClear()
    keeper.store(threadOf('Stale'))
    keeper.close()
    await vi.runAllTimersAsync()
    expect(api.save).not.toHaveBeenCalled()
    expect(kept.get(id)).toEqual(threadOf('Why?', 'And then?'))
  })

  it('leaves what can’t be sent as a copy the next keeper sends', async () => {
    const { api, kept, keeper } = await inAccount()
    api.save.mockImplementationOnce(failed)
    keeper.store(threadOf('Why?'))
    await keeper.handOver()
    expect(unsavedThreads(storage, BOOK)).toHaveLength(1)
    const next = keeperWith(api).keeper
    await next.keepInAccount()
    expect(next.view.thread).toEqual(threadOf('Why?'))
    expect([...kept.values()]).toEqual([threadOf('Why?')])
  })

  it('leaves this browser’s copy to the next keeper, and doesn’t move it into the account later', async () => {
    const { api } = fakeApi()
    const { keeper } = keeperWith(api)
    keeper.store(threadOf('Why?'))
    await keeper.handOver()
    saveThread(storage, BOOK, threadOf('Why?', 'And then?'))
    keeper.store(threadOf('Stale'))
    await keeper.keepInAccount()
    expect(loadThread(storage, BOOK)).toEqual(threadOf('Why?', 'And then?'))
    expect(api.save).not.toHaveBeenCalled()
  })

  it('waits for a copy still being sent, which would otherwise land on top of what comes next', async () => {
    const { api, kept } = fakeApi()
    saveUnsaved(storage, BOOK, 'left', threadOf('Left'))
    const release = holdNextSave({ api, kept })
    const { keeper } = keeperWith(api)
    void keeper.keepInAccount()
    const handedOver = vi.fn()
    const handing = keeper.handOver().then(handedOver)
    await vi.advanceTimersByTimeAsync(0)
    expect(handedOver).not.toHaveBeenCalled()
    release()
    await handing
    expect(kept.get('left')).toEqual(threadOf('Left'))
  })

  it('opens the conversation the last one had open, rather than the newest, when the account has it', async () => {
    const { api, kept } = fakeApi()
    kept.set('older', threadOf('Old'))
    kept.set('newest', threadOf('New'))
    const { keeper } = keeperWith(api)
    await keeper.keepInAccount('older')
    expect(keeper.view).toMatchObject({ id: 'older', thread: threadOf('Old') })
    const next = keeperWith(api).keeper
    await next.keepInAccount('gone')
    expect(next.view).toMatchObject({ id: 'newest' })
  })

  it('gives up a save that hangs, so it can’t land on top of what comes next, and keeps the copy', async () => {
    const { api, keeper } = await inAccount()
    let signal: AbortSignal | undefined
    api.save.mockImplementationOnce((_book, _id, _thread, given) => {
      signal = given
      return new Promise((resolve) => given?.addEventListener('abort', () => resolve({ ok: false, problem: 'failed' })))
    })
    keeper.store(threadOf('Why?'))
    const handing = keeper.handOver()
    await vi.advanceTimersByTimeAsync(0)
    expect(signal?.aborted).toBe(false)
    keeper.giveUp()
    await handing
    expect(signal?.aborted).toBe(true)
    expect(unsavedThreads(storage, BOOK)).toHaveLength(1)
    keeper.store(threadOf('Stale'))
    expect(unsavedThreads(storage, BOOK)[0]?.thread).toEqual(threadOf('Why?'))
  })
})
