import { beforeEach, describe, expect, it } from 'vitest'
import {
  AudioOfflineMissing,
  audiobookPageFromCopy,
  isAudioOfflineMissing,
} from '~/client/features/offline/audio-reader'
import { readAudioCopy, saveAudioCopy } from '~/client/features/offline/audio-store'
import { CHECK_WINDOW_MS, type OfflineEnv } from '~/client/features/offline/store'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { FakeOpfs } from '../../../../support/client/opfs'

const page = privateAudiobook({ files: [{ n: 1, bytes: 8, mediaType: 'audio/mp4' }], audioBytes: 8 })

let caches: FakeCacheStorage
let opfs: FakeOpfs
let env: OfflineEnv
let now: number

beforeEach(async () => {
  caches = new FakeCacheStorage()
  opfs = new FakeOpfs()
  now = 1_000
  env = { caches: caches.api, storage: memoryStorage(), now: () => now, files: async () => opfs.api }
  await opfs.put(`folio-audio/${BOOK_ID}/1.m4b`, '12345678')
})

describe('audiobookPageFromCopy', () => {
  it('opens the page from the copy, with the rating, reading status and journal hidden and no offer, marked offline', async () => {
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    expect(await audiobookPageFromCopy(BOOK_ID, env)).toEqual({
      format: 'audio',
      page,
      rating: { state: 'hidden' },
      status: { state: 'hidden' },
      journal: { state: 'hidden' },
      offer: null,
      offline: true,
    })
  })

  it('says the audiobook isn’t here when there’s no copy', async () => {
    const opening = audiobookPageFromCopy(BOOK_ID, env)
    await expect(opening).rejects.toBeInstanceOf(AudioOfflineMissing)
    await expect(opening).rejects.toMatchObject({ id: BOOK_ID })
  })

  it('deletes, rather than opens, a copy the server hasn’t confirmed within 30 days', async () => {
    await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
    now += CHECK_WINDOW_MS + 1
    await expect(audiobookPageFromCopy(BOOK_ID, env)).rejects.toBeInstanceOf(AudioOfflineMissing)
    expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
    expect(opfs.files()).toEqual({})
  })
})

describe('isAudioOfflineMissing', () => {
  it('knows the error by its name, as it comes back through the router', () => {
    expect(isAudioOfflineMissing(new AudioOfflineMissing(BOOK_ID))).toBe(true)
    expect(isAudioOfflineMissing(Object.assign(new Error('x'), { name: 'AudioOfflineMissing' }))).toBe(true)
    expect(isAudioOfflineMissing(new Error('x'))).toBe(false)
    expect(isAudioOfflineMissing('AudioOfflineMissing')).toBe(false)
  })
})
