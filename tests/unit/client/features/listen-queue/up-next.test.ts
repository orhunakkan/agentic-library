import { describe, expect, it, vi } from 'vitest'
import {
  AUTOPLAY_KEY,
  autoplayOn,
  setAutoplay,
  startedByHand,
  upNextFrom,
} from '~/client/features/listen-queue/up-next'
import type { QueueItem } from '~/shared/listen-queue/contract'

const EMMA: QueueItem = { book: 'emma', title: 'Emma', author: 'Jane Austen', kind: 'book', href: '/library/a/emma' }

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (i) => [...values.keys()][i] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  }
}

describe('the autoplay switch', () => {
  it('is on until the reader turns it off, and is kept on the device', () => {
    const storage = memoryStorage()
    expect(autoplayOn(storage)).toBe(true)
    setAutoplay(storage, false)
    expect([autoplayOn(storage), storage.getItem(AUTOPLAY_KEY)]).toEqual([false, 'off'])
    setAutoplay(storage, true)
    expect(autoplayOn(storage)).toBe(true)
  })

  it('is on where there is no storage', () => {
    expect(autoplayOn(null)).toBe(true)
    expect(AUTOPLAY_KEY).toBe('listen-queue-autoplay')
  })
})

describe('upNextFrom', () => {
  it('takes the next book off the queue, with its title, while autoplay is on, passing over the one that ended', async () => {
    const queue = { takeNext: vi.fn(async () => EMMA) }
    expect(await upNextFrom(queue, memoryStorage(), 'walden')).toEqual({ book: 'emma', title: 'Emma' })
    expect(queue.takeNext).toHaveBeenCalledWith('walden')
  })

  it('is null for an empty queue', async () => {
    expect(await upNextFrom({ takeNext: async () => null }, memoryStorage(), 'walden')).toBeNull()
  })

  it('leaves the queue alone while autoplay is off', async () => {
    const storage = memoryStorage()
    setAutoplay(storage, false)
    const queue = { takeNext: vi.fn(async () => EMMA) }
    expect(await upNextFrom(queue, storage, 'walden')).toBeNull()
    expect(queue.takeNext).not.toHaveBeenCalled()
  })
})

describe('startedByHand', () => {
  it('takes a queued book off the queue, quietly, and leaves one not queued alone', () => {
    const queue = { has: (book: string) => book === 'emma', remove: vi.fn(async () => true) }
    startedByHand(queue, 'emma')
    startedByHand(queue, 'walden')
    startedByHand(queue, null)
    expect(queue.remove.mock.calls).toEqual([['emma', { quiet: true }]])
  })
})
