import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onAudioCopiesChanged } from '~/client/features/offline/audio-changes'
import { holdingAudio } from '~/client/features/offline/audio-locks'
import {
  audioFile,
  audioWritable,
  canKeepAudio,
  listAudioCopies,
  readAudioCopy,
  removeAudioCopy,
  saveAudioCopy,
  sweepAudioOrphans,
} from '~/client/features/offline/audio-store'
import { type OfflineEnv, readChecked, removeDownload, saveBook } from '~/client/features/offline/store'
import {
  AUDIO_CACHE,
  AUDIO_SUMMARY_HEADER,
  audioCheckKey,
  decodeAudioSummary,
  offlineAudioUrl,
} from '~/shared/offline/audio'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { catalogueCopy, fileServer } from '../../../../fixtures/offline-books'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { FakeOpfs } from '../../../../support/client/opfs'

const OTHER_ID = '11111111-2222-4333-8444-555555555555'
const FOLDER = `folio-audio/${BOOK_ID}`
const COVER = `/account/books/${BOOK_ID}/cover?v=abcdef12`

/** The fixture audiobook in three small MP3s, so sizes are easy to write. */
const files = [1, 2, 3].map((n) => ({ n, bytes: n * 10, mediaType: 'audio/mpeg' as const }))
const page = privateAudiobook({
  type: 'mp3',
  fileCount: 3,
  files,
  audioBytes: 60,
  chapters: files.map(({ n }) => ({ position: n, title: `Part ${n}`, fileN: n, startMs: 0, durationMs: 60_000 })),
})

let caches: FakeCacheStorage
let opfs: FakeOpfs
let env: OfflineEnv
let now: number

beforeEach(() => {
  caches = new FakeCacheStorage()
  opfs = new FakeOpfs()
  now = 5_000
  env = { caches: caches.api, storage: memoryStorage(), now: () => now, files: async () => opfs.api }
})

/** Writes each file whole, as a finished download leaves it. */
async function writeAll(folder = FOLDER) {
  for (const file of files) await opfs.put(`${folder}/${file.n}.mp3`, 'x'.repeat(file.bytes))
}

const audioKeys = () => caches.caches.get(AUDIO_CACHE)?.paths() ?? []

describe('saveAudioCopy', () => {
  it('writes the entry once every file is whole, with its summary, and stamps it checked', async () => {
    await writeAll()
    const saved = await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    expect(saved).toEqual({ v: 1, id: BOOK_ID, account: 'ada', page, files, bytes: 60, savedAt: 5_000 })
    expect(await readAudioCopy(BOOK_ID, env)).toEqual(saved)
    const entry = await caches.caches.get(AUDIO_CACHE)?.match(offlineAudioUrl(BOOK_ID))
    expect(decodeAudioSummary(entry?.headers.get(AUDIO_SUMMARY_HEADER) ?? null)).toMatchObject({
      id: BOOK_ID,
      title: 'The Waves',
      bytes: 60,
    })
    expect(readChecked(env.storage)[audioCheckKey(BOOK_ID)]).toBe(5_000)
  })

  it('refuses, writing no entry, while a file is missing or the wrong size', async () => {
    await opfs.put(`${FOLDER}/1.mp3`, 'x'.repeat(10))
    await opfs.put(`${FOLDER}/2.mp3`, 'x'.repeat(19))
    await expect(saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)).rejects.toThrow(/2\.mp3/)
    await opfs.put(`${FOLDER}/2.mp3`, 'x'.repeat(20))
    await expect(saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)).rejects.toThrow(/3\.mp3/)
    expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
    expect(readChecked(env.storage)).toEqual({})
  })

  it('refuses where this browser has no Cache Storage or no file system', async () => {
    await writeAll()
    await expect(saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, { ...env, caches: null })).rejects.toThrow()
    await expect(saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, { ...env, files: undefined })).rejects.toThrow()
  })
})

describe('reading copies', () => {
  it('lists the copies here, newest first, and makes no cache to say there are none', async () => {
    expect(await listAudioCopies(env)).toEqual([])
    expect(caches.caches.has(AUDIO_CACHE)).toBe(false)
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    now = 9_000
    const other = privateAudiobook({
      id: OTHER_ID,
      title: 'Orlando',
      files: [{ n: 1, bytes: 4, mediaType: 'audio/mp4' }],
    })
    await opfs.put(`folio-audio/${OTHER_ID}/1.m4b`, 'abcd')
    await saveAudioCopy({ id: OTHER_ID, account: 'ada', page: other }, env)
    expect((await listAudioCopies(env)).map((c) => [c.title, c.savedAt])).toEqual([
      ['Orlando', 9_000],
      ['The Waves', 5_000],
    ])
  })

  it('skips an entry whose summary is broken or missing', async () => {
    const cache = await caches.open(AUDIO_CACHE)
    await cache.put(offlineAudioUrl(OTHER_ID), new Response('{}'))
    await cache.put(offlineAudioUrl(BOOK_ID), new Response('{}', { headers: { [AUDIO_SUMMARY_HEADER]: 'nope' } }))
    expect(await listAudioCopies(env)).toEqual([])
    expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
  })

  it('gives each file back from the device, by number, or null when it isn’t here', async () => {
    await writeAll()
    const second = await audioFile(BOOK_ID, 2, env)
    expect(second?.size).toBe(20)
    expect(await second?.text()).toBe('x'.repeat(20))
    await opfs.put(`folio-audio/${OTHER_ID}/1.m4b`, 'abcd')
    expect(await (await audioFile(OTHER_ID, 1, env))?.text()).toBe('abcd')
    expect(await audioFile(BOOK_ID, 4, env)).toBeNull()
    expect(await audioFile(OTHER_ID, 2, env)).toBeNull()
    expect(await audioFile(BOOK_ID, 1, { ...env, files: undefined })).toBeNull()
    expect(await audioFile(BOOK_ID, 1, { ...env, files: async () => null })).toBeNull()
  })
})

describe('onAudioCopiesChanged', () => {
  it('says when a copy is saved, and when one is removed: before its files go, and once they have', async () => {
    const changes: unknown[] = []
    const filesAtRemoval: number[] = []
    const stop = onAudioCopiesChanged((change) => {
      changes.push(change)
      if (change.kind !== 'saved') filesAtRemoval.push(Object.keys(opfs.files()).length)
    })
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await removeAudioCopy(BOOK_ID, env)
    stop()
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    expect(changes).toEqual([
      { kind: 'saved', id: BOOK_ID },
      { kind: 'removing', id: BOOK_ID },
      { kind: 'removed', id: BOOK_ID },
    ])
    expect(filesAtRemoval).toEqual([3, 0])
  })
})

describe('canKeepAudio', () => {
  it('needs both Cache Storage and a file system it can write', async () => {
    expect(await canKeepAudio(env)).toBe(true)
    expect(await canKeepAudio({ ...env, caches: null })).toBe(false)
    expect(await canKeepAudio({ ...env, files: async () => null })).toBe(false)
    expect(await canKeepAudio({ ...env, files: undefined })).toBe(false)
  })
})

describe('a file system that answers oddly', () => {
  it('throws what isn’t a missing file, such as a file where the folder should be', async () => {
    await opfs.put(`folio-audio/${BOOK_ID}`, 'not a folder')
    await expect(audioFile(BOOK_ID, 1, env)).rejects.toThrow(/is a file/)
  })

  it('runs a download without a lock, and sweeps, where the browser has no Web Locks', async () => {
    vi.stubGlobal('navigator', {})
    expect(await holdingAudio(BOOK_ID, async () => 'ran')).toBe('ran')
    await opfs.put(`${FOLDER}/1.mp3`, 'half')
    await sweepAudioOrphans(env)
    expect(opfs.files()).toEqual({})
  })
})

describe('audioWritable', () => {
  it('starts a file afresh, or carries on from a given byte, keeping the ones before it', async () => {
    const fresh = await audioWritable(BOOK_ID, files[0] as (typeof files)[0], 0, env)
    await fresh.write('abcdef')
    await fresh.close()
    expect(opfs.files()).toEqual({ [`${FOLDER}/1.mp3`]: 6 })
    const resumed = await audioWritable(BOOK_ID, files[0] as (typeof files)[0], 4, env)
    await resumed.write('XYZ')
    await resumed.close()
    expect(await (await audioFile(BOOK_ID, 1, env))?.text()).toBe('abcdXYZ')
    const again = await audioWritable(BOOK_ID, files[0] as (typeof files)[0], 0, env)
    await again.write('n')
    await again.close()
    expect(await (await audioFile(BOOK_ID, 1, env))?.text()).toBe('n')
  })

  it('refuses to carry on past the bytes the file holds, which would leave zeros in the gap', async () => {
    const file = files[0] as (typeof files)[0]
    await expect(audioWritable(BOOK_ID, file, 4, env)).rejects.toThrow()
    await opfs.put(`${FOLDER}/1.mp3`, 'ab')
    await expect(audioWritable(BOOK_ID, file, 4, env)).rejects.toThrow(/holds 2 bytes/)
    expect(opfs.files()).toEqual({ [`${FOLDER}/1.mp3`]: 2 })
  })

  it('throws where there’s no file system', async () => {
    await expect(
      audioWritable(BOOK_ID, files[0] as (typeof files)[0], 0, { ...env, files: undefined }),
    ).rejects.toThrow()
  })
})

describe('removeAudioCopy', () => {
  it('deletes the folder, the entry, the cover and the check stamp', async () => {
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await (await caches.open(AUDIO_CACHE)).put(COVER, new Response('png'))
    await removeAudioCopy(BOOK_ID, env)
    expect(opfs.files()).toEqual({})
    expect(opfs.folders()).not.toContain(FOLDER)
    expect(audioKeys()).toEqual([])
    expect(readChecked(env.storage)).toEqual({})
  })

  it('keeps the app’s files while a book is downloaded, and drops them with the last download', async () => {
    caches.fetcher = fileServer().fetcher
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await saveBook(catalogueCopy(), {}, env)
    await caches.open('folio-app-abc')
    await removeAudioCopy(BOOK_ID, env)
    expect(await caches.has('folio-app-abc')).toBe(true)
    await removeDownload('essays', env)
    expect(await caches.has('folio-app-abc')).toBe(false)
  })

  it('leaves the other copies alone, and does nothing for a copy that isn’t here', async () => {
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await removeAudioCopy(OTHER_ID, env)
    await removeAudioCopy(OTHER_ID, { ...env, files: undefined })
    expect(await readAudioCopy(BOOK_ID, env)).not.toBeNull()
    expect(Object.keys(opfs.files())).toHaveLength(3)
  })
})

describe('sweepAudioOrphans', () => {
  it('keeps a whole copy, and deletes a folder with no entry and a cover with no copy', async () => {
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await opfs.put(`folio-audio/${OTHER_ID}/1.m4b`, 'half')
    const cache = await caches.open(AUDIO_CACHE)
    await cache.put(`/account/books/${OTHER_ID}/cover`, new Response('png'))
    await cache.put('/offline-audio/stray.json', new Response('{}'))
    await sweepAudioOrphans(env)
    expect(opfs.folders()).toEqual(['folio-audio', FOLDER])
    expect(audioKeys()).toEqual([offlineAudioUrl(BOOK_ID)])
  })

  it('deletes a copy whose file is missing or the wrong size, entry, cover and folder', async () => {
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await (await caches.open(AUDIO_CACHE)).put(COVER, new Response('png'))
    await opfs.put(`${FOLDER}/3.mp3`, 'short')
    await sweepAudioOrphans(env)
    expect(await listAudioCopies(env)).toEqual([])
    expect(audioKeys()).toEqual([])
    expect(opfs.folders()).toEqual(['folio-audio'])
  })

  it('leaves a copy, its cover and its folder alone while a download of it holds the lock', async () => {
    await writeAll()
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    await (await caches.open(AUDIO_CACHE)).put(COVER, new Response('png'))
    await opfs.put(`${FOLDER}/3.mp3`, 'being rewritten')
    await holdingAudio(BOOK_ID, () => sweepAudioOrphans(env))
    expect(audioKeys()).toEqual([COVER, offlineAudioUrl(BOOK_ID)].sort())
    expect(opfs.folders()).toEqual(['folio-audio', FOLDER])
  })

  it('deletes a stray cover where no audiobook was ever downloaded', async () => {
    await (await caches.open(AUDIO_CACHE)).put(COVER, new Response('png'))
    await sweepAudioOrphans(env)
    expect(audioKeys()).toEqual([])
    expect(opfs.folders()).toEqual([])
  })

  it('leaves a folder alone while its download holds the lock', async () => {
    await opfs.put(`${FOLDER}/1.mp3`, 'half')
    await holdingAudio(BOOK_ID, () => sweepAudioOrphans(env))
    expect(opfs.files()).toEqual({ [`${FOLDER}/1.mp3`]: 4 })
    await sweepAudioOrphans(env)
    expect(opfs.files()).toEqual({})
  })

  it('does nothing where this browser has no file system or no caches', async () => {
    await opfs.put(`${FOLDER}/1.mp3`, 'half')
    await sweepAudioOrphans({ ...env, files: undefined })
    await sweepAudioOrphans({ ...env, caches: null })
    expect(opfs.files()).toEqual({ [`${FOLDER}/1.mp3`]: 4 })
  })
})
