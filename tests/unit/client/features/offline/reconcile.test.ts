import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readAudioCopy, saveAudioCopy } from '~/client/features/offline/audio-store'
import { readMarks, saveMarks } from '~/client/features/offline/marks-store'
import {
  forgetGoneAudioCopy,
  forgetGoneCopy,
  forgetGoneRepoCopy,
  forgetUnlistedCopies,
  forgetUnlistedRepoCopies,
  reconcileDownloads,
} from '~/client/features/offline/reconcile'
import { readRepoCopy, saveRepoCopy } from '~/client/features/offline/repo-store'
import { type OfflineEnv, readChecked, readCopy, saveBook } from '~/client/features/offline/store'
import { audioCheckKey } from '~/shared/offline/audio'
import { REPOS_CACHE, repoCheckKey, repoFileUrl } from '~/shared/offline/repo'
import { SHARE_CACHE, SHARE_MAX_AGE_MS, SHARE_SAVED_HEADER, sharedFileUrl } from '~/shared/share/stash'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import { catalogueCopy, fileServer, PRIVATE_ID, PRIVATE_SLUG, privateCopy } from '../../../../fixtures/offline-books'
import {
  NEW_COMMIT,
  OLD_COMMIT,
  REPO_FILES,
  REPO_FOLDERS,
  REPO_ID,
  repoFile,
  repoView,
} from '../../../../fixtures/offline-repos'
import { BOOK_ID, privateAudiobook } from '../../../../fixtures/private-books'
import { FakeOpfs } from '../../../../support/client/opfs'

let storage: FakeCacheStorage
let opfs: FakeOpfs
let env: OfflineEnv
let now: number
const deps = () => ({ refreshAppCache: vi.fn(async () => {}) })

beforeEach(async () => {
  storage = new FakeCacheStorage()
  storage.fetcher = fileServer().fetcher
  now = 1000
  opfs = new FakeOpfs()
  env = { caches: storage.api, storage: memoryStorage(), now: () => now, files: async () => opfs.api }
  await saveBook(catalogueCopy(), {}, env)
  await saveBook(privateCopy('ada'), {}, env)
})

const AUDIO_OTHER = '22222222-3333-4444-8555-666666666666'

/** Saves a downloaded audiobook as `account`'s, under `id`. */
async function keepAudio(account: string, id = BOOK_ID) {
  await opfs.put(`folio-audio/${id}/1.m4b`, 'abcd')
  const page = privateAudiobook({ id, files: [{ n: 1, bytes: 4, mediaType: 'audio/mp4' }], audioBytes: 4 })
  await saveAudioCopy({ id, account, page }, env)
}

const slugs = async () => [(await readCopy('essays', env))?.slug, (await readCopy(PRIVATE_SLUG, env))?.slug]

/** Saves a whole copy of the fixture repository as `account`'s, under `id`. */
const keep = async (account: string, id = REPO_ID) => {
  async function* files() {
    yield REPO_FILES.map((p) => repoFile(p))
  }
  const repo = repoView({ id })
  await saveRepoCopy({ id, account, repo, folders: REPO_FOLDERS, files: REPO_FILES }, files(), {}, env)
}

describe('reconcileDownloads', () => {
  it('signed out, deletes private copies and keeps the catalogue’s, then refreshes the app files', async () => {
    const d = deps()
    await reconcileDownloads(null, env, d)
    expect(await slugs()).toEqual(['essays', undefined])
    expect(d.refreshAppCache).toHaveBeenCalledOnce()
  })

  it('sweeps files shared over an hour ago and never opened, signed in or out, and keeps newer ones', async () => {
    now = 10 * SHARE_MAX_AGE_MS
    const shared = await storage.open(SHARE_CACHE)
    const put = (id: string, savedAt: number) =>
      shared.put(sharedFileUrl(id, 0), new Response('book', { headers: { [SHARE_SAVED_HEADER]: String(savedAt) } }))
    await put('0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', now - SHARE_MAX_AGE_MS - 1)
    await put('1c9b6a2f-4d3e-4f70-9bac-2d3e4f5a6b7c', now - 1000)
    await reconcileDownloads(null, env, deps())
    expect(shared.paths()).toEqual([sharedFileUrl('1c9b6a2f-4d3e-4f70-9bac-2d3e4f5a6b7c', 0)])
    now += SHARE_MAX_AGE_MS
    await reconcileDownloads({ username: 'ada' }, env, deps())
    expect(shared.paths()).toEqual([])
  })

  describe('highlights and bookmarks kept with a download', () => {
    const marks = (account: string, book: string) => saveMarks({ account, book, highlights: [], bookmarks: [] }, env)

    it('signed out, deletes every one, a catalogue book’s too', async () => {
      await marks('ada', 'essays')
      await reconcileDownloads(null, env, deps())
      expect(await readMarks('essays', env)).toBeNull()
    })

    it('signed in, deletes another account’s and keeps this account’s', async () => {
      await marks('bob', 'essays')
      await marks('ada', PRIVATE_SLUG)
      await reconcileDownloads({ username: 'ada' }, env, deps())
      expect(await readMarks('essays', env)).toBeNull()
      expect(await readMarks(PRIVATE_SLUG, env)).toMatchObject({ account: 'ada' })
    })
  })

  it('a null viewer from a database outage deletes them the same way', async () => {
    await reconcileDownloads(null, env, deps())
    expect(readChecked(env.storage)).toEqual({})
  })

  it('signed in as someone else, deletes the other username’s copies', async () => {
    await reconcileDownloads({ username: 'bob' }, env, deps())
    expect(await slugs()).toEqual(['essays', undefined])
  })

  it('signed in as the owner, keeps them and stamps them as confirmed', async () => {
    now = 9000
    await reconcileDownloads({ username: 'ada' }, env, deps())
    expect(await slugs()).toEqual(['essays', PRIVATE_SLUG])
    expect(readChecked(env.storage)).toEqual({ [PRIVATE_SLUG]: 9000 })
  })

  it('deletes the files a tab closed partway through a repository update left, and keeps the copy', async () => {
    await keep('ada')
    const repos = await storage.open(REPOS_CACHE)
    await repos.put(repoFileUrl(REPO_ID, NEW_COMMIT, 'README.md'), Response.json(repoFile('README.md', 'new')))
    await reconcileDownloads({ username: 'ada' }, env, deps())
    expect(repos.paths().some((p) => p.includes(NEW_COMMIT))).toBe(false)
    expect((await readRepoCopy(REPO_ID, env))?.commit).toBe(OLD_COMMIT)
  })

  describe('repository copies', () => {
    it('signed out, deletes every one', async () => {
      await keep('ada')
      await reconcileDownloads(null, env, deps())
      expect(await readRepoCopy(REPO_ID, env)).toBeNull()
      expect(readChecked(env.storage)[repoCheckKey(REPO_ID)]).toBeUndefined()
    })

    it('signed in, deletes another account’s, and stamps this account’s as checked', async () => {
      const other = '0f8fad5b-d9cb-469f-a165-70867728950e'
      await keep('ada')
      await keep('grace', other)
      now = 9000
      await reconcileDownloads({ username: 'ada' }, env, deps())
      expect(await readRepoCopy(other, env)).toBeNull()
      expect((await readRepoCopy(REPO_ID, env))?.account).toBe('ada')
      expect(readChecked(env.storage)[repoCheckKey(REPO_ID)]).toBe(9000)
      expect(readChecked(env.storage)[repoCheckKey(other)]).toBeUndefined()
    })

    it('forgetUnlistedRepoCopies keeps the ones the list shows, and forgetGoneRepoCopy deletes one', async () => {
      const other = '0f8fad5b-d9cb-469f-a165-70867728950e'
      await keep('ada')
      await keep('ada', other)
      await forgetUnlistedRepoCopies([REPO_ID], env)
      expect(await readRepoCopy(other, env)).toBeNull()
      expect(await readRepoCopy(REPO_ID, env)).not.toBeNull()
      await forgetGoneRepoCopy(REPO_ID, env)
      expect(await readRepoCopy(REPO_ID, env)).toBeNull()
      await expect(forgetUnlistedRepoCopies([], { ...env, caches: null })).resolves.toBeUndefined()
      await expect(forgetGoneRepoCopy(REPO_ID, { ...env, caches: null })).resolves.toBeUndefined()
      const refusing = {
        has: async () => Promise.reject(new DOMException('blocked', 'SecurityError')),
      } as unknown as CacheStorage
      await expect(forgetGoneRepoCopy(REPO_ID, { ...env, caches: refusing })).resolves.toBeUndefined()
      await expect(forgetGoneCopy(PRIVATE_SLUG, { ...env, caches: refusing })).resolves.toBeUndefined()
    })
  })

  describe('downloaded audiobooks', () => {
    it('signed out, deletes every one', async () => {
      await keepAudio('ada')
      await reconcileDownloads(null, env, deps())
      expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
      expect(opfs.files()).toEqual({})
    })

    it('signed in, deletes another account’s, and stamps this account’s as checked', async () => {
      await keepAudio('ada')
      await keepAudio('grace', AUDIO_OTHER)
      now = 9000
      await reconcileDownloads({ username: 'ada' }, env, deps())
      expect(await readAudioCopy(AUDIO_OTHER, env)).toBeNull()
      expect((await readAudioCopy(BOOK_ID, env))?.account).toBe('ada')
      expect(readChecked(env.storage)[audioCheckKey(BOOK_ID)]).toBe(9000)
      expect(readChecked(env.storage)[audioCheckKey(AUDIO_OTHER)]).toBeUndefined()
      expect(Object.keys(opfs.files())).toEqual([`folio-audio/${BOOK_ID}/1.m4b`])
    })

    it('sweeps a folder a closed tab left with no entry', async () => {
      await keepAudio('ada')
      await opfs.put(`folio-audio/${AUDIO_OTHER}/1.mp3`, 'half')
      await reconcileDownloads({ username: 'ada' }, env, deps())
      expect(Object.keys(opfs.files())).toEqual([`folio-audio/${BOOK_ID}/1.m4b`])
    })

    it('forgetUnlistedCopies deletes the ones My books no longer lists, and forgetGoneAudioCopy deletes one', async () => {
      await keepAudio('ada')
      await keepAudio('ada', AUDIO_OTHER)
      await forgetUnlistedCopies([PRIVATE_ID, BOOK_ID], env)
      expect(await readAudioCopy(AUDIO_OTHER, env)).toBeNull()
      expect(await readAudioCopy(BOOK_ID, env)).not.toBeNull()
      expect(await slugs()).toEqual(['essays', PRIVATE_SLUG])
      await forgetGoneAudioCopy(BOOK_ID, env)
      expect(await readAudioCopy(BOOK_ID, env)).toBeNull()
      const refusing = {
        has: async () => Promise.reject(new DOMException('blocked', 'SecurityError')),
      } as unknown as CacheStorage
      await expect(forgetGoneAudioCopy(BOOK_ID, { ...env, caches: refusing })).resolves.toBeUndefined()
    })
  })

  it('swallows a failure, and does nothing without Cache Storage', async () => {
    const failing = { refreshAppCache: vi.fn(async () => Promise.reject(new Error('offline'))) }
    await expect(reconcileDownloads({ username: 'ada' }, env, failing)).resolves.toBeUndefined()
    const d = deps()
    await reconcileDownloads(null, { ...env, caches: null }, d)
    expect(d.refreshAppCache).not.toHaveBeenCalled()
  })
})

describe('forgetGoneCopy and forgetUnlistedCopies', () => {
  it('delete a private copy the server says is gone, never a catalogue one', async () => {
    await forgetGoneCopy('essays', env)
    await forgetGoneCopy(PRIVATE_SLUG, env)
    expect(await slugs()).toEqual(['essays', undefined])
  })

  it('keep the private copies My books lists, and delete the rest', async () => {
    await forgetUnlistedCopies([PRIVATE_ID], env)
    expect(await slugs()).toEqual(['essays', PRIVATE_SLUG])
    await forgetUnlistedCopies([], env)
    expect(await slugs()).toEqual(['essays', undefined])
    await expect(forgetUnlistedCopies([], { ...env, caches: null })).resolves.toBeUndefined()
  })
})
