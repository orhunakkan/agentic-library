import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  audioSource,
  followAudioCopies,
  forgetAudioSources,
  prepareAudioSources,
} from '~/client/features/offline/audio-sources'
import { removeAudioCopy, saveAudioCopy } from '~/client/features/offline/audio-store'
import { CHECK_WINDOW_MS, type OfflineEnv } from '~/client/features/offline/store'
import { AUDIO_CACHE } from '~/shared/offline/audio'
import { type FakeCache, FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { FakeOpfs } from '../../../../support/client/opfs'

const OTHER_ID = '11111111-2222-4333-8444-555555555555'

const files = [1, 2].map((n) => ({ n, bytes: n * 4, mediaType: 'audio/mpeg' as const }))
const twoFiles = (id: string) =>
  privateAudiobook({
    id,
    type: 'mp3',
    fileCount: 2,
    files,
    audioBytes: 12,
    chapters: files.map(({ n }) => ({ position: n, title: `Part ${n}`, fileN: n, startMs: 0, durationMs: 60_000 })),
  })

const href = (id: string, n: number) => `/account/books/${id}/audio/${n}`

let caches: FakeCacheStorage
let opfs: FakeOpfs
let env: OfflineEnv
let now: number

/** Downloads audiobook `id`, as a finished download leaves it. */
async function keep(id: string) {
  for (const file of files) await opfs.put(`folio-audio/${id}/${file.n}.mp3`, 'x'.repeat(file.bytes))
  await saveAudioCopy({ id, account: 'ada', page: twoFiles(id) }, env)
}

beforeEach(() => {
  caches = new FakeCacheStorage()
  opfs = new FakeOpfs()
  now = 1_000
  env = { caches: caches.api, storage: memoryStorage(), now: () => now, files: async () => opfs.api }
})

afterEach(async () => {
  forgetAudioSources(BOOK_ID)
  forgetAudioSources(OTHER_ID)
})

describe('audioSource', () => {
  it('answers a file that isn’t downloaded with its own address', () => {
    expect(audioSource(href(BOOK_ID, 1))).toBe(href(BOOK_ID, 1))
    expect(audioSource('/audio/e1.mp3')).toBe('/audio/e1.mp3')
  })

  it('answers each downloaded file with an object URL of the file on the device', async () => {
    await keep(BOOK_ID)
    await prepareAudioSources(env)
    const first = audioSource(href(BOOK_ID, 1))
    expect(first).toMatch(/^blob:/)
    expect(audioSource(href(BOOK_ID, 2))).toMatch(/^blob:/)
    expect(audioSource(href(BOOK_ID, 2))).not.toBe(first)
    expect(audioSource(href(BOOK_ID, 3))).toBe(href(BOOK_ID, 3))
  })
})

describe('prepareAudioSources', () => {
  it('leaves out a copy not checked within the window, and a file that’s gone', async () => {
    await keep(BOOK_ID)
    await keep(OTHER_ID)
    await opfs.root
      .getDirectoryHandle('folio-audio')
      .then((root) => root.getDirectoryHandle(OTHER_ID))
      .then((folder) => folder.removeEntry('2.mp3'))
    now += CHECK_WINDOW_MS + 1
    await prepareAudioSources(env)
    expect(audioSource(href(BOOK_ID, 1))).toBe(href(BOOK_ID, 1))
    now = 1_000
    await prepareAudioSources(env)
    expect(audioSource(href(OTHER_ID, 1))).toMatch(/^blob:/)
    expect(audioSource(href(OTHER_ID, 2))).toBe(href(OTHER_ID, 2))
  })

  it('keeps the URLs of copies still here, and revokes those of copies gone', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await keep(BOOK_ID)
    await keep(OTHER_ID)
    await prepareAudioSources(env)
    const kept = audioSource(href(BOOK_ID, 1))
    const gone = audioSource(href(OTHER_ID, 1))
    await removeAudioCopy(OTHER_ID, env)
    await prepareAudioSources(env)
    expect(audioSource(href(BOOK_ID, 1))).toBe(kept)
    expect(audioSource(href(OTHER_ID, 1))).toBe(href(OTHER_ID, 1))
    expect(revoke).toHaveBeenCalledWith(gone)
    expect(revoke).not.toHaveBeenCalledWith(kept)
  })

  it('runs one call at a time, so two at once leave one URL a file', async () => {
    const create = vi.spyOn(URL, 'createObjectURL')
    await keep(BOOK_ID)
    await Promise.all([prepareAudioSources(env), prepareAudioSources(env)])
    expect(create).toHaveBeenCalledTimes(2)
  })

  it('maps nothing where the browser keeps no files', async () => {
    await keep(BOOK_ID)
    await prepareAudioSources({ ...env, files: undefined })
    expect(audioSource(href(BOOK_ID, 1))).toBe(href(BOOK_ID, 1))
  })
})

describe('forgetAudioSources', () => {
  it('revokes one book’s URLs, and leaves the others', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await keep(BOOK_ID)
    await keep(OTHER_ID)
    await prepareAudioSources(env)
    const url = audioSource(href(BOOK_ID, 1))
    forgetAudioSources(BOOK_ID)
    expect(revoke).toHaveBeenCalledWith(url)
    expect(audioSource(href(BOOK_ID, 1))).toBe(href(BOOK_ID, 1))
    expect(audioSource(href(OTHER_ID, 1))).toMatch(/^blob:/)
  })
})

describe('followAudioCopies', () => {
  /** Lets the chain of preparations that a change started run out. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

  it('maps a copy once it is saved', async () => {
    const stop = followAudioCopies(() => {}, env)
    await keep(BOOK_ID)
    await settle()
    stop()
    expect(audioSource(href(BOOK_ID, 1))).toMatch(/^blob:/)
  })

  it('stops what plays from a copy before it goes, and leaves no URL of it once it has', async () => {
    await keep(BOOK_ID)
    await keep(OTHER_ID)
    await prepareAudioSources(env)
    const cache = caches.caches.get(AUDIO_CACHE) as FakeCache
    const remove = cache.delete.bind(cache)
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    /** The cache is slow to delete, as a browser's can be, so the map is read again while the copy is still whole. */
    vi.spyOn(cache, 'delete').mockImplementation(async (request) => {
      await gate
      return remove(request)
    })
    const stopped: { id: string; files: number }[] = []
    const stop = followAudioCopies((id) => stopped.push({ id, files: Object.keys(opfs.files()).length }), env)
    const removing = removeAudioCopy(BOOK_ID, env)
    await settle()
    open()
    await removing
    await settle()
    stop()
    expect(stopped).toEqual([{ id: BOOK_ID, files: 4 }])
    expect(audioSource(href(BOOK_ID, 1))).toBe(href(BOOK_ID, 1))
    expect(audioSource(href(OTHER_ID, 1))).toMatch(/^blob:/)
  })
})
