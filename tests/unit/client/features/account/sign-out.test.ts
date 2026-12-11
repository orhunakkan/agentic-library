import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  beforeSignOut,
  clearBrowserAccountData,
  SIGN_OUT_WAIT_MS,
  signOutSubmit,
} from '~/client/features/account/sign-out'
import { saveMarks } from '~/client/features/offline/marks-store'
import { PENDING_KEY, pendingChanges } from '~/client/features/offline/pending-changes'
import { ACCOUNT_KEY } from '~/client/features/sync/local'
import { privateBookSlug } from '~/shared/content/book-slug'
import { FakeCacheStorage } from '../../../../fixtures/cache-storage'

const store = vi.hoisted(() => ({ forgetAccountFiles: vi.fn(async () => {}) }))
vi.mock('~/client/features/offline/store', () => store)

const PRIVATE_1234 = privateBookSlug('12341234-0000-4000-8000-000000000000')

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(entries))
  return {
    get length() {
      return map.size
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  }
}

const entry = (slug: string) => ({ bookSlug: slug, bookTitle: slug, chapterTitle: 'c', href: `/read/${slug}/c`, at: 1 })
const browser = () =>
  memoryStorage({
    'recent-reading': JSON.stringify([entry(PRIVATE_1234), entry('emma')]),
    [`ask:${PRIVATE_1234}`]: '{}',
    'ask:emma': '{}',
    [`read-aloud-pos:${PRIVATE_1234}`]: '{}',
    'read-aloud-pos:emma': '{}',
    [`listen-pos:${privateBookSlug('6f1c0000-0000-4000-8000-000000000000')}:1`]: '{"v":1,"ms":1000,"at":1}',
    'listen-pos:the-prophet:ep_1': '{"v":1,"ms":1000,"at":1}',
    'reader-prefs': '{"theme":"dark"}',
    [`recap-dismissed:${PRIVATE_1234}`]: '1',
    'recap-dismissed:emma': '1',
    'recap-offers': 'off',
    'page-locale': 'en-XA',
  })
const keys = (storage: Storage) => [...Array(storage.length)].map((_, i) => storage.key(i)).sort()

afterEach(() => {
  vi.useRealTimers()
})

describe('beforeSignOut', () => {
  it('sends what the outbox holds, then forgets private books and switches the outbox off', async () => {
    const order: string[] = []
    const storage = browser()
    const outbox = {
      flush: vi.fn(async (options?: { keepalive?: boolean }) => {
        order.push(`flush ${options?.keepalive}`)
        expect(storage.getItem(`ask:${PRIVATE_1234}`)).not.toBeNull()
      }),
      enable: vi.fn((account: string | null) => void order.push(`enable ${account}`)),
    }
    const forget = vi.fn(async () => void order.push('forget downloads'))
    await beforeSignOut(storage, outbox, forget, () => void order.push('count time'))
    expect(order).toEqual(['count time', 'flush true', 'forget downloads', 'enable null'])
    expect(keys(storage)).toEqual([
      'ask:emma',
      'listen-pos:the-prophet:ep_1',
      'read-aloud-pos:emma',
      'reader-prefs',
      'recap-dismissed:emma',
      'recap-offers',
      'recent-reading',
    ])
    expect(JSON.parse(storage.getItem('recent-reading') ?? '[]')).toEqual([entry('emma')])
  })

  it('still clears when the outbox takes longer than 1.5 seconds, or fails', async () => {
    vi.useFakeTimers()
    const storage = browser()
    const outbox = { flush: vi.fn(() => new Promise<void>(() => {})), enable: vi.fn() }
    const signingOut = beforeSignOut(storage, outbox)
    await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS - 1)
    expect(storage.getItem(`ask:${PRIVATE_1234}`)).not.toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await signingOut
    expect(storage.getItem(`ask:${PRIVATE_1234}`)).toBeNull()
    expect(outbox.enable).toHaveBeenCalledWith(null)

    const failing = browser()
    const enable = vi.fn()
    const forget = () => Promise.reject(new Error('blocked'))
    await beforeSignOut(failing, { flush: () => Promise.reject(new Error('offline')), enable }, forget)
    expect(failing.getItem(`read-aloud-pos:${PRIVATE_1234}`)).toBeNull()
    expect(enable).toHaveBeenCalledWith(null)
  })

  it('forgets the account’s files, shared files not yet opened included, unless told otherwise', async () => {
    store.forgetAccountFiles.mockClear()
    await beforeSignOut(browser(), { flush: async () => {}, enable: vi.fn() }, undefined, () => {})
    expect(store.forgetAccountFiles).toHaveBeenCalledTimes(1)
  })
})

describe('beforeSignOut and the changes made offline', () => {
  it('sends the queue alongside the outbox, then forgets it with the rest of the account’s data', async () => {
    const order: string[] = []
    const outbox = {
      flush: vi.fn(async () => void order.push('flush')),
      enable: vi.fn(() => void order.push('enable null')),
    }
    const pending = {
      send: vi.fn(async () => void order.push('send queue')),
      forget: vi.fn(() => void order.push('forget queue')),
    }
    const forget = async () => void order.push('forget downloads')
    await beforeSignOut(browser(), outbox, forget, () => {}, pending)
    expect(order).toEqual(['flush', 'send queue', 'forget downloads', 'forget queue', 'enable null'])
  })

  it('stops keeping highlights with downloads before it forgets them, so a late write can’t bring them back', async () => {
    const pending = { send: async () => {}, forget: vi.fn() }
    let savedDuring = true
    const forget = async () => {
      const caches = new FakeCacheStorage()
      await saveMarks(
        { account: 'ada', book: 'essays', highlights: [], bookmarks: [] },
        {
          caches: caches.api,
          storage: null,
          now: () => 1,
        },
      )
      savedDuring = (await caches.keys()).length > 0
    }
    await beforeSignOut(browser(), { flush: async () => {}, enable: vi.fn() }, forget, () => {}, pending)
    expect(savedDuring).toBe(false)
  })

  it('forgets the queue after 1.5 seconds when it can’t be sent by then, or fails', async () => {
    vi.useFakeTimers()
    const pending = { send: vi.fn(() => new Promise<void>(() => {})), forget: vi.fn() }
    const outbox = { flush: async () => {}, enable: vi.fn() }
    const signingOut = beforeSignOut(
      browser(),
      outbox,
      async () => {},
      () => {},
      pending,
    )
    await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS - 1)
    expect(pending.forget).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await signingOut
    expect(pending.forget).toHaveBeenCalledTimes(1)

    const failing = { send: () => Promise.reject(new Error('offline')), forget: vi.fn() }
    await beforeSignOut(
      browser(),
      outbox,
      async () => {},
      () => {},
      failing,
    )
    expect(failing.forget).toHaveBeenCalledTimes(1)
  })

  it('sends the queue as the account signed in here, and nothing as anyone else, by default', async () => {
    const storage = browser()
    storage.setItem(ACCOUNT_KEY, 'ada')
    vi.stubGlobal('localStorage', storage)
    const fetchSpy = vi.fn(async () => Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      pendingChanges.add('ada', { kind: 'highlight-delete', id: 'h1', book: 'emma', at: 1 })
      await beforeSignOut(
        storage,
        { flush: async () => {}, enable: vi.fn() },
        async () => {},
        () => {},
      )
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(storage.getItem(PENDING_KEY)).toBeNull()

      pendingChanges.add('bea', { kind: 'highlight-delete', id: 'h2', book: 'emma', at: 2 })
      await beforeSignOut(
        storage,
        { flush: async () => {}, enable: vi.fn() },
        async () => {},
        () => {},
      )
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(storage.getItem(PENDING_KEY)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('clearBrowserAccountData', () => {
  it('forgets the private books and keeps the catalogue’s places and the settings', () => {
    const storage = browser()
    clearBrowserAccountData(storage)
    expect(keys(storage)).toEqual([
      'ask:emma',
      'listen-pos:the-prophet:ep_1',
      'read-aloud-pos:emma',
      'reader-prefs',
      'recap-dismissed:emma',
      'recap-offers',
      'recent-reading',
    ])
    clearBrowserAccountData(null)
  })
})

describe('signOutSubmit', () => {
  it('holds the form’s post until the browser is ready, then submits it', async () => {
    const preventDefault = vi.fn()
    const submit = vi.fn()
    signOutSubmit({ preventDefault, currentTarget: { submit } as unknown as HTMLFormElement })
    expect(preventDefault).toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  })
})
