import { beforeEach, describe, expect, it } from 'vitest'
import { onAudioCopiesChanged } from '~/client/features/offline/audio-changes'
import { holdingAudio } from '~/client/features/offline/audio-locks'
import { MARKS_CACHE, marksUrl, readMarks, saveMarks } from '~/client/features/offline/marks-store'
import {
  BOOKS_CACHE,
  CHECK_WINDOW_MS,
  CHECKED_KEY,
  clearAppCache,
  forgetAccountFiles,
  forgetPrivateDownloads,
  hasDownloads,
  hasRepoCopies,
  inBatches,
  listDownloads,
  mayOpen,
  type OfflineEnv,
  offlineEnv,
  privateFiles,
  readChecked,
  readCopy,
  readNav,
  removeDownload,
  saveBook,
  saveNav,
  stampChecked,
  sweepOrphans,
} from '~/client/features/offline/store'
import { privateBookSlug } from '~/shared/content/book-slug'
import { AUDIO_CACHE, audioCheckKey, offlineAudioUrl } from '~/shared/offline/audio'
import { OFFLINE_NAV_URL } from '~/shared/offline/book'
import { REPOS_CACHE, repoCheckKey, repoCopyUrl } from '~/shared/offline/repo'
import { SHARE_CACHE, sharedFileUrl } from '~/shared/share/stash'
import { FakeCacheStorage, memoryStorage } from '../../../../fixtures/cache-storage'
import {
  CATALOGUE_PICTURE,
  catalogueCopy,
  fileServer,
  PRIVATE_COVER,
  PRIVATE_PICTURE,
  PRIVATE_SLUG,
  privateCopy,
} from '../../../../fixtures/offline-books'
import { REPO_ID } from '../../../../fixtures/offline-repos'
import { BOOK_ID } from '../../../../fixtures/private-books'
import { FakeOpfs } from '../../../../support/client/opfs'

let storage: FakeCacheStorage
let env: OfflineEnv
let now: number

beforeEach(() => {
  storage = new FakeCacheStorage()
  storage.fetcher = fileServer().fetcher
  now = 1_000_000
  env = { caches: storage.api, storage: memoryStorage(), now: () => now }
})

const books = () => storage.caches.get(BOOKS_CACHE)

describe('saveBook', () => {
  it('writes the book after its pictures and cover, with its summary', async () => {
    const order: string[] = []
    const cache = await storage.open(BOOKS_CACHE)
    const put = cache.put.bind(cache)
    cache.put = async (request, response) => {
      order.push(String(request))
      return put(request, response)
    }
    const add = cache.add.bind(cache)
    cache.add = async (request) => {
      order.push(new URL((request as Request).url).pathname)
      return add(request)
    }
    await saveBook(catalogueCopy(), {}, env)
    expect(order).toEqual([CATALOGUE_PICTURE, '/covers/essays.svg', '/offline/essays.json'])
    expect(await readCopy('essays', env)).toEqual(catalogueCopy())
    expect(await listDownloads(env)).toEqual([
      {
        slug: 'essays',
        title: 'Essays',
        author: 'Author',
        owner: null,
        bytes: 2048,
        savedAt: now,
        start: '/read/essays/history',
      },
    ])
  })

  it('leaves nothing when a picture fails or the download is cancelled', async () => {
    storage.fetcher = fileServer((url) => url.endsWith('.svg')).fetcher
    await expect(saveBook(catalogueCopy(), {}, env)).rejects.toThrow()
    expect(books()?.paths()).toEqual([])
    storage.fetcher = fileServer().fetcher
    const controller = new AbortController()
    const saving = saveBook(catalogueCopy(), { signal: controller.signal, onFile: () => controller.abort() }, env)
    await expect(saving).rejects.toThrow()
    expect(books()?.paths()).toEqual([])
    expect(await hasDownloads(env)).toBe(false)
  })

  it('keeps the old copy when a refresh fails, and drops pictures a new copy no longer has', async () => {
    await saveBook(catalogueCopy(), {}, env)
    storage.fetcher = fileServer(() => true).fetcher
    await expect(saveBook(catalogueCopy({ version: '1111111111111111' }), {}, env)).rejects.toThrow()
    expect((await readCopy('essays', env))?.version).toBe('0123456789abcdef')
    storage.fetcher = fileServer().fetcher
    await saveBook(catalogueCopy({ pictures: [] }), {}, env)
    expect(books()?.paths()).toEqual(['/covers/essays.svg', '/offline/essays.json'])
  })

  it('stamps a private copy as confirmed', async () => {
    await saveBook(privateCopy(), {}, env)
    expect(readChecked(env.storage)).toEqual({ [PRIVATE_SLUG]: now })
    expect(books()?.paths()).toEqual([PRIVATE_COVER, PRIVATE_PICTURE, `/offline/${PRIVATE_SLUG}.json`].sort())
  })

  it('refuses without Cache Storage', async () => {
    await expect(saveBook(catalogueCopy(), {}, { ...env, caches: null })).rejects.toThrow('not available')
  })
})

describe('listDownloads and readCopy', () => {
  it('list newest first, and never create the cache', async () => {
    expect(await listDownloads(env)).toEqual([])
    expect(await readCopy('essays', env)).toBeNull()
    expect(await readNav(env)).toBeNull()
    expect(await storage.keys()).toEqual([])
    await saveBook(catalogueCopy(), {}, env)
    now += 1000
    await saveBook(privateCopy(), {}, env)
    expect((await listDownloads(env)).map((d) => d.slug)).toEqual([PRIVATE_SLUG, 'essays'])
  })

  it('treat a copy this version can’t read as not downloaded', async () => {
    const cache = await storage.open(BOOKS_CACHE)
    await cache.put('/offline/essays.json', Response.json({ ...catalogueCopy(), v: 2 }))
    expect(await readCopy('essays', env)).toBeNull()
    await cache.put('/offline/essays.json', new Response('not json'))
    expect(await readCopy('essays', env)).toBeNull()
    expect(await listDownloads(env)).toEqual([])
  })
})

describe('removeDownload', () => {
  it('takes only that book’s pictures and cover', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveBook(privateCopy(), {}, env)
    await removeDownload(PRIVATE_SLUG, env)
    expect(books()?.paths()).toEqual([CATALOGUE_PICTURE, '/covers/essays.svg', '/offline/essays.json'].sort())
    expect(readChecked(env.storage)).toEqual({})
  })

  it('takes the book’s highlights and bookmarks kept with it, and only that book’s', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveBook(privateCopy(), {}, env)
    const marks = { account: 'ada', highlights: [], bookmarks: [] }
    await saveMarks({ ...marks, book: 'essays' }, env)
    await saveMarks({ ...marks, book: PRIVATE_SLUG }, env)
    await removeDownload(PRIVATE_SLUG, env)
    expect(storage.caches.get(MARKS_CACHE)?.paths()).toEqual([marksUrl('essays')])
  })

  it('with the last download gone, deletes the highlights and bookmarks cache too', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveMarks({ account: 'ada', book: 'essays', highlights: [], bookmarks: [] }, env)
    await removeDownload('essays', env)
    expect(await storage.has(MARKS_CACHE)).toBe(false)
  })

  it('with the last book, deletes the cache, the sidebar’s data and the app files', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveNav({ stats: {} }, env)
    expect(await readNav(env)).toEqual({ stats: {} })
    await storage.open('folio-app-abc')
    await storage.open('folio-offline-v3')
    await removeDownload('essays', env)
    expect(await storage.keys()).toEqual(['folio-offline-v3'])
  })

  it('with the last book, keeps the app files and the sidebar’s data while a repository copy is saved', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveNav({ stats: {} }, env)
    await storage.open('folio-app-abc')
    await (await storage.open(REPOS_CACHE)).put(repoCopyUrl(REPO_ID), Response.json({}))
    expect(await hasRepoCopies(env)).toBe(true)
    await removeDownload('essays', env)
    expect(await listDownloads(env)).toEqual([])
    expect(await hasDownloads(env)).toBe(true)
    expect(await storage.has('folio-app-abc')).toBe(true)
    expect(await readNav(env)).toEqual({ stats: {} })
  })

  it('with the last book, keeps the app files and the sidebar’s data while an audiobook is downloaded', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveNav({ stats: {} }, env)
    await storage.open('folio-app-abc')
    await (await storage.open(AUDIO_CACHE)).put(offlineAudioUrl(BOOK_ID), Response.json({}))
    await removeDownload('essays', env)
    expect(await listDownloads(env)).toEqual([])
    expect(await hasDownloads(env)).toBe(true)
    expect(await storage.has('folio-app-abc')).toBe(true)
    expect(await storage.has(AUDIO_CACHE)).toBe(true)
    expect(await readNav(env)).toEqual({ stats: {} })
  })

  it('counts an audiobook copy’s entry as a download, and not its cover alone', async () => {
    const audio = await storage.open(AUDIO_CACHE)
    await audio.put(`/account/books/${BOOK_ID}/cover?v=1`, new Response('png'))
    expect(await hasDownloads(env)).toBe(false)
    await audio.put(offlineAudioUrl(BOOK_ID), Response.json({}))
    expect(await hasDownloads(env)).toBe(true)
  })

  it('counts an audiobook still downloading, which has no entry yet', async () => {
    expect(await holdingAudio(BOOK_ID, () => hasDownloads(env))).toBe(true)
  })

  it('with the last download gone, deletes the audio cache too', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await (await storage.open(AUDIO_CACHE)).put(`/account/books/${BOOK_ID}/cover?v=1`, new Response('png'))
    await removeDownload('essays', env)
    expect(await storage.has(AUDIO_CACHE)).toBe(false)
  })

  it('counts a repository copy’s entry as a download, and not its files alone', async () => {
    expect(await hasRepoCopies(env)).toBe(false)
    const repos = await storage.open(REPOS_CACHE)
    await repos.put(`/offline-repos/${REPO_ID}/${'1'.repeat(40)}/files/README.md.json`, Response.json({}))
    expect(await hasDownloads(env)).toBe(false)
    await repos.put(repoCopyUrl(REPO_ID), Response.json({}))
    expect(await hasDownloads(env)).toBe(true)
  })

  it('reads a malformed sidebar copy as none', async () => {
    await (await storage.open(BOOKS_CACHE)).put(OFFLINE_NAV_URL, new Response('{not json'))
    expect(await readNav(env)).toBeNull()
  })
})

describe('forgetPrivateDownloads', () => {
  it('removes every downloaded audiobook: entries, covers, folders, half-written ones too, and their stamps', async () => {
    const opfs = new FakeOpfs()
    env = { ...env, files: async () => opfs.api }
    const other = '11111111-2222-4333-8444-555555555555'
    await opfs.put(`folio-audio/${BOOK_ID}/1.m4b`, 'abcd')
    await opfs.put(`folio-audio/${other}/1.mp3`, 'half')
    const audio = await storage.open(AUDIO_CACHE)
    await audio.put(offlineAudioUrl(BOOK_ID), Response.json({}))
    await audio.put(`/account/books/${BOOK_ID}/cover?v=1`, new Response('png'))
    stampChecked([audioCheckKey(BOOK_ID)], env)
    const changes: unknown[] = []
    const stop = onAudioCopiesChanged((change) => changes.push({ ...change, files: opfs.folders().length }))
    await forgetPrivateDownloads(env)
    stop()
    expect(changes).toEqual([
      { kind: 'removing', id: BOOK_ID, files: 3 },
      { kind: 'removed', id: BOOK_ID, files: 0 },
    ])
    expect(opfs.folders()).toEqual([])
    expect(await storage.has(AUDIO_CACHE)).toBe(false)
    expect(env.storage?.getItem(CHECKED_KEY)).toBeNull()
    await forgetPrivateDownloads(env)
  })

  it('removes private copies, orphans included, and keeps catalogue copies', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveBook(privateCopy(), {}, env)
    await (await storage.open(BOOKS_CACHE)).put(
      '/account/books/11111111-2222-4333-8444-555555555555/images/1',
      new Response('x'),
    )
    stampChecked([privateBookSlug('11111111-2222-4333-8444-555555555555')], env)
    await forgetPrivateDownloads(env)
    expect(books()?.paths()).toEqual([CATALOGUE_PICTURE, '/covers/essays.svg', '/offline/essays.json'].sort())
    expect(env.storage?.getItem(CHECKED_KEY)).toBeNull()
  })

  it('removes every book’s highlights and bookmarks, a catalogue book’s too, since each is an account’s', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveMarks({ account: 'ada', book: 'essays', highlights: [], bookmarks: [] }, env)
    await forgetPrivateDownloads(env)
    expect(await readCopy('essays', env)).not.toBeNull()
    expect(await readMarks('essays', env)).toBeNull()
  })

  it('removes every repository copy, which always belongs to an account, and its check stamp', async () => {
    await saveBook(catalogueCopy(), {}, env)
    const repos = await storage.open(REPOS_CACHE)
    await repos.put(repoCopyUrl(REPO_ID), Response.json({}))
    stampChecked([repoCheckKey(REPO_ID)], env)
    await forgetPrivateDownloads(env)
    expect(await storage.has(REPOS_CACHE)).toBe(false)
    expect(readChecked(env.storage)).toEqual({})
    expect(await readCopy('essays', env)).not.toBeNull()
  })

  it('keeps a file shared while signed out, so it is still there once the reader signs in', async () => {
    const shared = await storage.open(SHARE_CACHE)
    await shared.put(sharedFileUrl('0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', 0), new Response('book'))
    await forgetPrivateDownloads(env)
    expect(await storage.has(SHARE_CACHE)).toBe(true)
  })

  it('does nothing harmful when nothing is downloaded', async () => {
    await forgetPrivateDownloads(env)
    await sweepOrphans(env)
    await clearAppCache(env)
    expect(await storage.keys()).toEqual([])
  })
})

describe('forgetAccountFiles', () => {
  it('removes private downloads and files shared to Folio and not yet opened, so the next account finds neither', async () => {
    await saveBook(catalogueCopy(), {}, env)
    await saveBook(privateCopy(), {}, env)
    const shared = await storage.open(SHARE_CACHE)
    await shared.put(sharedFileUrl('0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b', 0), new Response('book'))
    await forgetAccountFiles(env)
    expect(await storage.has(SHARE_CACHE)).toBe(false)
    expect(books()?.paths()).toEqual([CATALOGUE_PICTURE, '/covers/essays.svg', '/offline/essays.json'].sort())
  })
})

describe('sweepOrphans', () => {
  it('deletes entries whose book isn’t there', async () => {
    await saveBook(catalogueCopy(), {}, env)
    const cache = await storage.open(BOOKS_CACHE)
    await cache.put('/images/walden/0123456789ab.png', new Response('x'))
    await sweepOrphans(env)
    expect(books()?.paths()).toEqual([CATALOGUE_PICTURE, '/covers/essays.svg', '/offline/essays.json'].sort())
    await cache.delete('/offline/essays.json')
    await sweepOrphans(env)
    expect(await storage.has(BOOKS_CACHE)).toBe(false)
  })
})

describe('offline-checked', () => {
  it('lets a private copy open for 30 days after its last check, a catalogue copy always', () => {
    expect(mayOpen('essays', env)).toBe(true)
    expect(mayOpen(PRIVATE_SLUG, env)).toBe(false)
    stampChecked([PRIVATE_SLUG], env)
    now += CHECK_WINDOW_MS
    expect(mayOpen(PRIVATE_SLUG, env)).toBe(true)
    now += 1
    expect(mayOpen(PRIVATE_SLUG, env)).toBe(false)
  })

  it('treats a blocked or malformed store as no memory, not an error', () => {
    const blocked = { ...env, storage: memoryStorage({}, { blocked: true }) }
    expect(() => stampChecked([PRIVATE_SLUG], blocked)).not.toThrow()
    expect(readChecked(blocked.storage)).toEqual({})
    expect(mayOpen(PRIVATE_SLUG, blocked)).toBe(false)
    env.storage?.setItem(CHECKED_KEY, '[1]')
    expect(readChecked(env.storage)).toEqual({})
    env.storage?.setItem(CHECKED_KEY, JSON.stringify({ a: 1, b: 'x' }))
    expect(readChecked(env.storage)).toEqual({ a: 1 })
    stampChecked([], env)
  })
})

describe('inBatches and offlineEnv', () => {
  it('runs at most `limit` at once and stops at the first failure', async () => {
    let running = 0
    let most = 0
    await inBatches([1, 2, 3, 4, 5], 2, async () => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 1))
      running--
    })
    expect(most).toBe(2)
    await expect(
      inBatches([1, 2], 2, async (n) => {
        if (n === 2) throw new Error('two')
      }),
    ).rejects.toThrow('two')
  })

  it('has no Cache Storage under Node, and keeps working without it', async () => {
    const plain = offlineEnv()
    expect(plain.caches).toBeNull()
    expect(await listDownloads(plain)).toEqual([])
    await removeDownload('essays', plain)
    await saveNav({}, plain)
    expect(OFFLINE_NAV_URL).toBe('/offline/nav.json')
    expect(await plain.files?.()).toBeNull()
  })

  it('finds the private file system only where files there can be written in place', async () => {
    const root = {} as FileSystemDirectoryHandle
    const storage = { getDirectory: async () => root }
    const writable = { prototype: { createWritable() {} } }
    expect(await privateFiles(storage, writable)).toBe(root)
    expect(await privateFiles(storage, { prototype: {} })).toBeNull()
    expect(await privateFiles(storage, undefined)).toBeNull()
    expect(await privateFiles(undefined, writable)).toBeNull()
    expect(
      await privateFiles({ getDirectory: () => Promise.reject(new DOMException('no', 'SecurityError')) }, writable),
    ).toBeNull()
  })
})
