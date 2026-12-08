import { describe, expect, it } from 'vitest'
import {
  clearPrivateThreads,
  clearThread,
  clearUnsaved,
  clearUnsavedThreads,
  emptyThread,
  loadThread,
  MAX_TURNS,
  parseThread,
  saveThread,
  saveUnsaved,
  threadKey,
  unsavedThreads,
} from '~/client/features/ask/thread-store'
import type { Thread } from '~/shared/ask/thread'
import { privateBookSlug } from '~/shared/content/book-slug'

function memoryStorage(full = false): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (full) throw new DOMException('quota', 'QuotaExceededError')
      data.set(k, v)
    },
    removeItem: (k) => {
      data.delete(k)
    },
    clear: () => data.clear(),
  }
}

const blocked = new Proxy({} as Storage, {
  get() {
    throw new DOMException('blocked', 'SecurityError')
  },
})

const turn = (i: number, role: 'user' | 'assistant' = i % 2 ? 'assistant' : 'user') => ({
  role,
  text: `turn ${i}`,
  citations: [],
  at: 1_000 + i,
})

describe('the thread store', () => {
  it('saves and loads a thread per book', () => {
    const storage = memoryStorage()
    const thread: Thread = {
      v: 1,
      wholeBook: true,
      turns: [
        turn(0),
        {
          ...turn(1),
          citations: [{ pageHref: '/read/b/functions/3', label: 'Ch. 4 · p. 3', citedText: 'x' }],
          stopped: true,
        },
      ],
    }
    expect(saveThread(storage, 'b', thread)).toBe(true)
    expect(storage.getItem(threadKey('b'))).not.toBeNull()
    expect(loadThread(storage, 'b')).toEqual(thread)
    expect(loadThread(storage, 'other')).toEqual(emptyThread())
  })

  it('keeps at most 20 turns, dropping the oldest', () => {
    const storage = memoryStorage()
    const turns = Array.from({ length: MAX_TURNS + 5 }, (_, i) => turn(i))
    saveThread(storage, 'b', { v: 1, wholeBook: false, turns })
    const loaded = loadThread(storage, 'b')
    expect(loaded.turns).toHaveLength(MAX_TURNS)
    expect(loaded.turns[0]?.text).toBe('turn 5')
    expect(parseThread(JSON.stringify({ v: 1, turns })).turns).toHaveLength(MAX_TURNS)
  })

  it('reads bad JSON, or anything that is not a thread, as an empty thread', () => {
    expect(parseThread('{oops')).toEqual(emptyThread())
    expect(parseThread(null)).toEqual(emptyThread())
    expect(parseThread(JSON.stringify({ v: 2, turns: [turn(0)] }))).toEqual(emptyThread())
    expect(parseThread(JSON.stringify([turn(0)]))).toEqual(emptyThread())
  })

  it('saves and loads tutor mode with the thread', () => {
    const storage = memoryStorage()
    const thread: Thread = { v: 1, wholeBook: false, tutor: true, turns: [turn(0)] }
    saveThread(storage, 'b', thread)
    expect(JSON.parse(storage.getItem(threadKey('b')) ?? '{}')).toMatchObject({ tutor: true })
    expect(loadThread(storage, 'b')).toEqual(thread)
  })

  it('treats a full or blocked store as no memory, without throwing', () => {
    expect(saveThread(memoryStorage(true), 'b', emptyThread())).toBe(false)
    expect(saveThread(blocked, 'b', emptyThread())).toBe(false)
    expect(saveThread(null, 'b', emptyThread())).toBe(false)
    expect(loadThread(blocked, 'b')).toEqual(emptyThread())
    expect(() => clearThread(blocked, 'b')).not.toThrow()
    expect(() => clearPrivateThreads(blocked)).not.toThrow()
  })

  it('clears one book, or every private book on sign-out', () => {
    const storage = memoryStorage()
    const firstPrivate = privateBookSlug('11111111-1111-4111-8111-111111111111')
    const secondPrivate = privateBookSlug('22222222-2222-4222-8222-222222222222')
    for (const slug of ['pride-and-prejudice', firstPrivate, secondPrivate]) saveThread(storage, slug, emptyThread())
    storage.setItem('recent-reading', '[]')
    clearThread(storage, firstPrivate)
    expect(storage.getItem(threadKey(firstPrivate))).toBeNull()
    clearPrivateThreads(storage)
    expect(storage.getItem(threadKey(secondPrivate))).toBeNull()
    expect(storage.getItem(threadKey('pride-and-prejudice'))).not.toBeNull()
    expect(storage.getItem('recent-reading')).toBe('[]')
  })
})

describe('unsaved copies of conversations kept in the account', () => {
  const thread: Thread = { v: 1, wholeBook: false, turns: [turn(0), turn(1)] }

  it('keeps one per book and id until it is cleared, reading back only valid threads', () => {
    const storage = memoryStorage()
    saveUnsaved(storage, 'b', 'id-1', thread)
    saveUnsaved(storage, 'b', 'id-2', { ...thread, wholeBook: true })
    saveUnsaved(storage, 'other', 'id-3', thread)
    storage.setItem('ask-unsaved:b:broken', '{oops')
    expect(unsavedThreads(storage, 'b')).toEqual([
      { id: 'id-1', thread },
      { id: 'id-2', thread: { ...thread, wholeBook: true } },
    ])
    clearUnsaved(storage, 'b', 'id-1')
    expect(unsavedThreads(storage, 'b').map((u) => u.id)).toEqual(['id-2'])
  })

  it('clears every copy, as signing out and deleting what was kept do', () => {
    const storage = memoryStorage()
    saveUnsaved(storage, 'b', 'id-1', thread)
    saveUnsaved(storage, 'other', 'id-2', thread)
    saveThread(storage, 'b', thread)
    clearUnsavedThreads(storage)
    expect(unsavedThreads(storage, 'b')).toEqual([])
    expect(unsavedThreads(storage, 'other')).toEqual([])
    expect(loadThread(storage, 'b')).toEqual(thread)
    expect(() => clearUnsavedThreads(blocked)).not.toThrow()
    expect(unsavedThreads(blocked, 'b')).toEqual([])
  })
})
