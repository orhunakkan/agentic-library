import { beforeEach, describe, expect, it } from 'vitest'
import { readAudioCopy, saveAudioCopy } from '~/client/features/offline/audio-store'
import {
  allowanceText,
  listDeviceDownloads,
  removeDeviceDownload,
  storageUse,
  totalText,
} from '~/client/features/offline/device-downloads'
import { readRepoCopy, saveRepoCopy } from '~/client/features/offline/repo-store'
import { type OfflineEnv, readCopy, saveBook } from '~/client/features/offline/store'
import { MB } from '~/shared/import/limits'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { catalogueCopy, fileServer } from '../../../../fixtures/offline-books'
import { REPO_FILES, REPO_FOLDERS, REPO_ID, repoFile, repoView } from '../../../../fixtures/offline-repos'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'
import { FakeOpfs } from '../../../../support/client/opfs'

let storage: FakeCacheStorage
let opfs: FakeOpfs
let env: OfflineEnv
let now: number

beforeEach(() => {
  storage = new FakeCacheStorage()
  storage.fetcher = fileServer().fetcher
  opfs = new FakeOpfs()
  now = 1_000
  env = { caches: storage.api, storage: memoryStorage(), now: () => now, files: async () => opfs.api }
})

async function keepBook() {
  await saveBook(catalogueCopy(), {}, env)
}

async function keepRepo() {
  async function* files() {
    yield REPO_FILES.map((p) => repoFile(p))
  }
  await saveRepoCopy(
    { id: REPO_ID, account: 'ada', repo: repoView(), folders: REPO_FOLDERS, files: REPO_FILES },
    files(),
    {},
    env,
  )
}

async function keepAudio() {
  await opfs.put(`folio-audio/${BOOK_ID}/1.m4b`, 'abcd')
  const page = privateAudiobook({ files: [{ n: 1, bytes: 4, mediaType: 'audio/mp4' }], audioBytes: 4 })
  await saveAudioCopy({ id: BOOK_ID, account: 'ada', page }, env)
}

describe('listDeviceDownloads', () => {
  it('lists nothing when this browser keeps no downloads', async () => {
    expect(await listDeviceDownloads(env)).toEqual([])
    expect(await listDeviceDownloads({ ...env, caches: null })).toEqual([])
  })

  it('lists every book, repository and audiobook kept here, newest first, with its kind, title and size', async () => {
    await keepBook()
    now = 2_000
    await keepAudio()
    now = 3_000
    await keepRepo()
    const repoBytes = (await readRepoCopy(REPO_ID, env))?.bytes
    expect(await listDeviceDownloads(env)).toEqual([
      { kind: 'repository', id: REPO_ID, title: 'folio-test/sample', bytes: repoBytes, savedAt: 3_000 },
      { kind: 'audiobook', id: BOOK_ID, title: 'The Waves', bytes: 4, savedAt: 2_000 },
      { kind: 'book', id: 'essays', title: catalogueCopy().title, bytes: 2048, savedAt: 1_000 },
    ])
  })
})

describe('removeDeviceDownload', () => {
  it('removes the one download named, of its own kind, and leaves the others', async () => {
    await keepBook()
    await keepRepo()
    await keepAudio()
    await removeDeviceDownload({ kind: 'audiobook', id: BOOK_ID }, env)
    expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
    expect(opfs.files()).toEqual({})
    await removeDeviceDownload({ kind: 'repository', id: REPO_ID }, env)
    expect(await readRepoCopy(REPO_ID, env)).toBeNull()
    expect((await listDeviceDownloads(env)).map((d) => d.kind)).toEqual(['book'])
    await removeDeviceDownload({ kind: 'book', id: 'essays' }, env)
    expect(await readCopy('essays', env)).toBeNull()
    expect(await listDeviceDownloads(env)).toEqual([])
  })
})

describe('storageUse', () => {
  it('reads the browser’s allowance and what is in use', async () => {
    expect(await storageUse({ estimate: async () => ({ quota: 2_000, usage: 500 }) })).toEqual({
      quota: 2_000,
      usage: 500,
    })
    expect(await storageUse({ estimate: async () => ({ quota: 2_000 }) })).toEqual({ quota: 2_000, usage: 0 })
  })

  it('answers null when the browser gives no estimate, or no allowance in it', async () => {
    expect(await storageUse(null)).toBeNull()
    expect(await storageUse({ estimate: async () => ({ usage: 10 }) })).toBeNull()
    expect(await storageUse({ estimate: async () => Promise.reject(new Error('blocked')) })).toBeNull()
  })
})

describe('totalText', () => {
  it('counts the downloads and adds up their sizes', () => {
    const download = (bytes: number) => ({ kind: 'book' as const, id: 'x', title: 'X', bytes, savedAt: 1 })
    expect(totalText([download(300 * MB)], testI18n('en'))).toBe('1 download, 300 MB in all')
    expect(totalText([download(300 * MB), download(900 * MB)], testI18n('en'))).toBe('2 downloads, 1.2 GB in all')
  })

  it('writes a thousand downloads or more without grouping, as it did before translation', () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({
      kind: 'book' as const,
      id: `${i}`,
      title: 'X',
      bytes: MB,
      savedAt: 1,
    }))
    expect(totalText(many, testI18n('en'))).toMatch(/^1200 downloads, /)
  })
})

describe('allowanceText', () => {
  it('says how much this browser lets Folio use, and how much is in use', () => {
    expect(allowanceText({ quota: 10 * 1024 * MB, usage: 1536 * MB }, testI18n('en'))).toBe(
      'This browser lets Folio use about 10 GB; 1.5 GB is in use.',
    )
  })
})

describe('the downloads’ totals in the pseudo-locale', () => {
  it('leave no English', () => {
    const pseudo = testI18n('en-XA')
    const download = { kind: 'book' as const, id: 'x', title: 'X', bytes: 300 * MB, savedAt: 1 }
    const lines = [totalText([download], pseudo), allowanceText({ quota: 10 * 1024 * MB, usage: MB }, pseudo)]
    expect(untranslatedWords(lines, ['Folio'])).toEqual([])
  })
})
