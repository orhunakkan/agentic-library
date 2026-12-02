import { beforeEach, describe, expect, it } from 'vitest'
import { takeSharedFile } from '~/client/features/import/shared-files'
import {
  SHARE_CACHE,
  SHARE_MAX_AGE_MS,
  SHARE_NAME_HEADER,
  SHARE_SAVED_HEADER,
  sharedFileUrl,
} from '~/shared/share/stash'
import { FakeCacheStorage } from '../../../../fixtures/cache-storage'

const ID = '0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'
const OTHER = '1c9b6a2f-4d3e-4f70-9bac-2d3e4f5a6b7c'
const NOW = 1_800_000_000_000

let storage: FakeCacheStorage
const env = () => ({ caches: storage.api, now: () => NOW })

/** Stores a shared file the way the service worker does. */
async function stash(id: string, name: string, savedAt = NOW, body = 'book bytes', type = 'application/epub+zip') {
  const cache = await storage.open(SHARE_CACHE)
  await cache.put(
    sharedFileUrl(id, 0),
    new Response(body, {
      headers: {
        'content-type': type,
        [SHARE_NAME_HEADER]: encodeURIComponent(name),
        [SHARE_SAVED_HEADER]: String(savedAt),
      },
    }),
  )
}

const kept = () => storage.caches.get(SHARE_CACHE)?.paths() ?? []

beforeEach(() => {
  storage = new FakeCacheStorage()
})

describe('takeSharedFile', () => {
  it('gives back the shared file, with its name and type, and deletes it', async () => {
    await stash(ID, 'field-notes.epub')
    const file = await takeSharedFile(ID, env())
    expect(file?.name).toBe('field-notes.epub')
    expect(file?.type).toBe('application/epub+zip')
    expect(await file?.text()).toBe('book bytes')
    expect(kept()).toEqual([])
    expect(await takeSharedFile(ID, env())).toBeNull()
  })

  it('keeps a name with letters outside ASCII', async () => {
    await stash(ID, 'Çalıkuşu – Reşat Nuri.pdf', NOW, 'pdf', 'application/pdf')
    const file = await takeSharedFile(ID, env())
    expect(file?.name).toBe('Çalıkuşu – Reşat Nuri.pdf')
    expect(file?.type).toBe('application/pdf')
  })

  it('answers null for a share that isn’t there, or when there is no cache at all', async () => {
    expect(await takeSharedFile(ID, env())).toBeNull()
    expect(await storage.has(SHARE_CACHE)).toBe(false)
    await stash(OTHER, 'other.epub')
    expect(await takeSharedFile(ID, env())).toBeNull()
    expect(kept()).toEqual([sharedFileUrl(OTHER, 0)])
    expect(await takeSharedFile(ID, { caches: null, now: () => NOW })).toBeNull()
  })

  it('takes nothing for an id that isn’t a UUID', async () => {
    await stash(ID, 'field-notes.epub')
    expect(await takeSharedFile('../x', env())).toBeNull()
    expect(kept()).toEqual([sharedFileUrl(ID, 0)])
  })

  it('sweeps every share older than an hour, the one asked for included', async () => {
    await stash(ID, 'old.epub', NOW - SHARE_MAX_AGE_MS - 1)
    await stash(OTHER, 'recent.epub', NOW - SHARE_MAX_AGE_MS + 1000)
    const third = '2dac7b30-5e4f-4081-acbd-3e4f5a6b7c8d'
    await stash(third, 'older.epub', NOW - 2 * SHARE_MAX_AGE_MS)
    expect(await takeSharedFile(ID, env())).toBeNull()
    expect(kept()).toEqual([sharedFileUrl(OTHER, 0)])
  })

  it('sweeps an entry with no time it was saved', async () => {
    const cache = await storage.open(SHARE_CACHE)
    await cache.put(sharedFileUrl(OTHER, 0), new Response('x'))
    await stash(ID, 'field-notes.epub')
    expect(await takeSharedFile(ID, env())).not.toBeNull()
    expect(kept()).toEqual([])
  })

  it('names a file whose stored name can’t be decoded plainly', async () => {
    const cache = await storage.open(SHARE_CACHE)
    await cache.put(
      sharedFileUrl(ID, 0),
      new Response('x', { headers: { [SHARE_NAME_HEADER]: '%E0%A4%A', [SHARE_SAVED_HEADER]: String(NOW) } }),
    )
    const file = await takeSharedFile(ID, env())
    expect(file?.name).toBe('shared-book')
  })
})
