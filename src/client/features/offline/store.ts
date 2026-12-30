import { browserStorage, removeItem, writeItem } from '~/client/lib/storage-keys'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import { firstReadingHref } from '~/shared/content/reader-view'
import { isObject } from '~/shared/lib/json-shape'
import { AUDIO_CACHE, AUDIO_CHECK_PREFIX, AUDIO_FOLDER, audioKeyOf } from '~/shared/offline/audio'
import {
  OFFLINE_NAV_URL,
  type OfflineBook,
  offlineBookUrl,
  offlineCoverUrl,
  parseOfflineBook,
} from '~/shared/offline/book'
import { bookOfUrl } from '~/shared/offline/pictures'
import { REPO_CHECK_PREFIX, REPOS_CACHE, repoKeyOf } from '~/shared/offline/repo'
import { decodeSummary, encodeSummary, type OfflineSummary, SUMMARY_HEADER } from '~/shared/offline/summary'
import { SHARE_CACHE } from '~/shared/share/stash'
import { announceAudioChange } from './audio-changes'
import { audioDownloadsRunning } from './audio-locks'
import { forgetAllMarks, MARKS_CACHE, removeMarks } from './marks-store'

export const BOOKS_CACHE = 'folio-books-v1'
export const APP_CACHE_PREFIX = 'folio-app-'
export const CHECKED_KEY = 'offline-checked'
export const CHECK_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const FILE_CONCURRENCY = 2

export interface OfflineEnv {
  caches: CacheStorage | null
  storage: Storage | null
  now: () => number
  /**
   * The root of this origin's private file system, where downloaded audiobooks keep their audio, or null where the
   * browser can't write files there. A function, since `navigator.storage.getDirectory()` answers asynchronously and
   * only code that touches the audio needs it; left out where nothing does.
   */
  files?: () => Promise<FileSystemDirectoryHandle | null>
}

let fileRoot: Promise<FileSystemDirectoryHandle | null> | null = null

/**
 * The origin's private file system, where this browser has one it can write in place: older Safari has the folders
 * but not `createWritable`, and writing through a worker's sync handle there would be a second way of doing it.
 */
export function privateFiles(
  storage: Pick<StorageManager, 'getDirectory'> | undefined = globalThis.navigator?.storage,
  handle: { prototype: object } | undefined = globalThis.FileSystemFileHandle,
): Promise<FileSystemDirectoryHandle | null> {
  if (!storage?.getDirectory || !handle || !('createWritable' in handle.prototype)) return Promise.resolve(null)
  return storage.getDirectory().catch(() => null)
}

export function offlineEnv(): OfflineEnv {
  let cacheStorage: CacheStorage | null = null
  try {
    cacheStorage = typeof caches === 'undefined' ? null : caches
  } catch {}
  return {
    caches: cacheStorage,
    storage: browserStorage(),
    now: Date.now,
    files: () => {
      fileRoot ??= privateFiles()
      return fileRoot
    },
  }
}

/** Download cache `name`, or null when this browser has none: reading downloads never makes an empty cache. */
export async function existingCache(env: OfflineEnv, name: string): Promise<Cache | null> {
  if (!env.caches || !(await env.caches.has(name))) return null
  return env.caches.open(name)
}

const booksCache = (env: OfflineEnv) => existingCache(env, BOOKS_CACHE)

/** A cached response's JSON as `parse` reads it; null when there's no response, or its body isn't JSON. */
export async function parseCached<T>(
  response: Response | undefined,
  parse: (value: unknown) => T | null,
): Promise<T | null> {
  if (!response) return null
  try {
    return parse(await response.json())
  } catch {
    return null
  }
}

export const pathnameOf = (request: Request): string => new URL(request.url).pathname

const pathOf = (request: Request) => {
  const url = new URL(request.url)
  return { pathname: url.pathname, key: url.pathname + url.search }
}

/** A path on this site as a full URL, resolved against the page, or a stand-in origin where there is none. */
export const siteUrl = (path: string) =>
  new URL(path, typeof location === 'undefined' ? 'http://localhost' : location.href)

function siteRequest(path: string, signal?: AbortSignal): Request {
  return new Request(siteUrl(path), { credentials: 'same-origin', signal })
}

export async function inBatches<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T
      await task(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/** Lists valid cached summaries from `cacheName`, newest first; returns `[]` without creating the cache. */
export async function listCachedSummaries<T extends { savedAt: number }>(
  env: OfflineEnv,
  {
    cacheName,
    header,
    idOfPathname,
    decode,
    matches,
  }: {
    cacheName: string
    header: string
    idOfPathname: (pathname: string) => string | null
    decode: (raw: string | null) => T | null
    matches: (summary: T, id: string) => boolean
  },
): Promise<T[]> {
  const cache = await existingCache(env, cacheName)
  if (!cache) return []
  const summaries: T[] = []
  for (const request of await cache.keys()) {
    const id = idOfPathname(pathnameOf(request))
    if (!id) continue
    const summary = decode((await cache.match(request))?.headers.get(header) ?? null)
    if (summary && matches(summary, id)) summaries.push(summary)
  }
  return summaries.sort((a, b) => b.savedAt - a.savedAt)
}

export function listDownloads(env: OfflineEnv = offlineEnv()): Promise<OfflineSummary[]> {
  return listCachedSummaries(env, {
    cacheName: BOOKS_CACHE,
    header: SUMMARY_HEADER,
    idOfPathname: (pathname) => {
      const slug = bookOfUrl(pathname)
      return slug && pathname === offlineBookUrl(slug) ? slug : null
    },
    decode: decodeSummary,
    matches: (summary, slug) => summary.slug === slug,
  })
}

async function hasCacheCopy(
  env: OfflineEnv,
  cacheName: string,
  keyOf: (pathname: string) => { kind: string } | null,
): Promise<boolean> {
  const cache = await existingCache(env, cacheName)
  if (!cache) return false
  return (await cache.keys()).some((request) => keyOf(pathnameOf(request))?.kind === 'copy')
}

/** Whether this browser holds a downloaded repository: a copy entry in the repositories cache. */
export function hasRepoCopies(env: OfflineEnv = offlineEnv()): Promise<boolean> {
  return hasCacheCopy(env, REPOS_CACHE, repoKeyOf)
}

/** Whether this browser holds a downloaded audiobook: a copy entry in the audio cache. */
function hasAudioCopies(env: OfflineEnv): Promise<boolean> {
  return hasCacheCopy(env, AUDIO_CACHE, audioKeyOf)
}

/**
 * Whether this browser holds any download, a book, a repository or an audiobook, and so needs the app's files offline.
 * An audiobook still downloading, in any tab, counts: it has no entry until it ends, and needs the app's files then.
 */
export async function hasDownloads(env: OfflineEnv = offlineEnv()): Promise<boolean> {
  return (
    (await listDownloads(env)).length > 0 ||
    (await hasRepoCopies(env)) ||
    (await hasAudioCopies(env)) ||
    (await audioDownloadsRunning()).size > 0
  )
}

export async function readCopy(slug: string, env: OfflineEnv = offlineEnv()): Promise<OfflineBook | null> {
  const response = await (await booksCache(env))?.match(offlineBookUrl(slug))
  const book = await parseCached(response, parseOfflineBook)
  return book?.slug === slug ? book : null
}

export function bookFiles(book: OfflineBook): string[] {
  const cover = offlineCoverUrl(book.context)
  return cover && !book.pictures.includes(cover) ? [...book.pictures, cover] : [...book.pictures]
}

/** Deletes every cached entry in `cache` for which `matches` returns true. */
export async function deleteMatching(cache: Cache | null, matches: (request: Request) => boolean): Promise<void> {
  if (!cache) return
  for (const request of await cache.keys()) if (matches(request)) await cache.delete(request)
}

function removeEntries(cache: Cache, slug: string, keep: ReadonlySet<string> = new Set()) {
  return deleteMatching(cache, (request) => {
    const { pathname, key } = pathOf(request)
    return bookOfUrl(pathname) === slug && !keep.has(key)
  })
}

export interface SaveOptions {
  signal?: AbortSignal
  onFile?: () => void
}

/** Fetches each file into `cache`, `limit` at a time, calling `onFile` after each; throws if one fails or `signal` aborts. */
export async function addFiles(cache: Cache, files: readonly string[], limit: number, options: SaveOptions = {}) {
  const { signal, onFile } = options
  await inBatches(files, limit, async (file) => {
    signal?.throwIfAborted()
    await cache.add(siteRequest(file, signal))
    onFile?.()
  })
  signal?.throwIfAborted()
}

export async function saveBook(book: OfflineBook, options: SaveOptions = {}, env: OfflineEnv = offlineEnv()) {
  if (!env.caches) throw new Error('Cache Storage is not available')
  const cache = await env.caches.open(BOOKS_CACHE)
  const bookUrl = offlineBookUrl(book.slug)
  const had = (await cache.match(bookUrl)) !== undefined
  const files = bookFiles(book)
  try {
    await addFiles(cache, files, FILE_CONCURRENCY, options)
    const summary: OfflineSummary = {
      slug: book.slug,
      title: book.title,
      author: book.author,
      owner: book.owner,
      bytes: book.bytes,
      savedAt: env.now(),
      start: firstReadingHref(book.content),
    }
    await cache.put(
      bookUrl,
      new Response(JSON.stringify(book), {
        headers: { 'content-type': 'application/json', [SUMMARY_HEADER]: encodeSummary(summary) },
      }),
    )
  } catch (error) {
    if (!had) await removeEntries(cache, book.slug)
    throw error
  }
  await removeEntries(cache, book.slug, new Set([bookUrl, ...files]))
  if (isPrivateBookSlug(book.slug)) stampChecked([book.slug], env)
}

export async function saveNav(nav: unknown, env: OfflineEnv = offlineEnv()): Promise<void> {
  if (!env.caches) return
  const cache = await env.caches.open(BOOKS_CACHE)
  await cache.put(OFFLINE_NAV_URL, Response.json(nav))
}

export async function readNav<T>(env: OfflineEnv = offlineEnv()): Promise<T | null> {
  const response = await (await booksCache(env))?.match(OFFLINE_NAV_URL)
  return parseCached(response, (nav) => nav as T)
}

export async function clearAppCache(env: OfflineEnv = offlineEnv()): Promise<void> {
  if (!env.caches) return
  for (const name of await env.caches.keys()) if (name.startsWith(APP_CACHE_PREFIX)) await env.caches.delete(name)
}

/** Once the last download of any kind is gone, drops every download cache, the books' highlights and the app's files. */
export async function afterRemoval(env: OfflineEnv) {
  if (await hasDownloads(env)) return
  await env.caches?.delete(BOOKS_CACHE)
  await env.caches?.delete(REPOS_CACHE)
  await env.caches?.delete(AUDIO_CACHE)
  await env.caches?.delete(MARKS_CACHE)
  await clearAppCache(env)
}

export async function removeDownload(slug: string, env: OfflineEnv = offlineEnv()): Promise<void> {
  const cache = await booksCache(env)
  if (cache) await removeEntries(cache, slug)
  await removeMarks(slug, env)
  forgetChecked([slug], env)
  await afterRemoval(env)
}

/**
 * Deletes every downloaded audiobook, each always an account's: the player is told first, then the audio cache goes,
 * and the whole folder of files, so a download left half-written goes too; then the player is told they've gone.
 */
async function forgetAudioCopies(env: OfflineEnv): Promise<void> {
  const cache = await existingCache(env, AUDIO_CACHE)
  const ids: string[] = []
  for (const request of (await cache?.keys()) ?? []) {
    const key = audioKeyOf(pathnameOf(request))
    if (key?.kind === 'copy') ids.push(key.id)
  }
  for (const id of ids) announceAudioChange({ kind: 'removing', id })
  await env.caches?.delete(AUDIO_CACHE)
  const root = await env.files?.()
  await root?.removeEntry(AUDIO_FOLDER, { recursive: true }).catch(() => {})
  for (const id of ids) announceAudioChange({ kind: 'removed', id })
}

/**
 * Deletes every download tied to an account: private books, and every repository copy and audiobook, which always
 * are; and every book's highlights and bookmarks, which are an account's even in a catalogue book.
 */
export async function forgetPrivateDownloads(env: OfflineEnv = offlineEnv()): Promise<void> {
  await deleteMatching(await booksCache(env), (request) => isPrivateBookSlug(bookOfUrl(pathnameOf(request))))
  await env.caches?.delete(REPOS_CACHE)
  await forgetAllMarks(env)
  await forgetAudioCopies(env)
  const stale = Object.keys(readChecked(env.storage)).filter(
    (key) => key.startsWith(REPO_CHECK_PREFIX) || key.startsWith(AUDIO_CHECK_PREFIX) || isPrivateBookSlug(key),
  )
  forgetChecked(stale, env)
  await afterRemoval(env)
}

/**
 * Everything an account leaves in this browser's caches: its private downloads, and book files shared to Folio and
 * not opened yet. Signing out and deleting the account call it. A signed-out page calls only forgetPrivateDownloads,
 * so a file shared while signed out is still there once the reader signs in; the importer sweeps it after an hour.
 */
export async function forgetAccountFiles(env: OfflineEnv = offlineEnv()): Promise<void> {
  await forgetPrivateDownloads(env)
  await env.caches?.delete(SHARE_CACHE)
}

export async function sweepOrphans(env: OfflineEnv = offlineEnv()): Promise<void> {
  const cache = await booksCache(env)
  if (cache) {
    const books = new Set((await listDownloads(env)).map((download) => download.slug))
    await deleteMatching(cache, (request) => {
      const slug = bookOfUrl(pathnameOf(request))
      return slug !== null && !books.has(slug)
    })
  }
  await afterRemoval(env)
}

export function readChecked(storage: Storage | null): Record<string, number> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(CHECKED_KEY) ?? '{}')
    if (!isObject(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => typeof e[1] === 'number'))
  } catch {
    return {}
  }
}

function writeChecked(storage: Storage | null, checked: Record<string, number>) {
  if (Object.keys(checked).length === 0) removeItem(storage, CHECKED_KEY)
  else writeItem(storage, CHECKED_KEY, JSON.stringify(checked))
}

export function stampChecked(slugs: readonly string[], env: OfflineEnv = offlineEnv()): void {
  if (slugs.length === 0) return
  const checked = readChecked(env.storage)
  for (const slug of slugs) checked[slug] = env.now()
  writeChecked(env.storage, checked)
}

export function forgetChecked(slugs: readonly string[], env: OfflineEnv = offlineEnv()) {
  const checked = readChecked(env.storage)
  if (!slugs.some((slug) => slug in checked)) return
  for (const slug of slugs) delete checked[slug]
  writeChecked(env.storage, checked)
}

/** Whether a stamp is within the check window: a private download the server hasn't confirmed for longer won't open. */
export function checkedLately(key: string, env: OfflineEnv = offlineEnv()): boolean {
  const at = readChecked(env.storage)[key]
  return at !== undefined && env.now() - at <= CHECK_WINDOW_MS
}

export function mayOpen(slug: string, env: OfflineEnv = offlineEnv()): boolean {
  return !isPrivateBookSlug(slug) || checkedLately(slug, env)
}
