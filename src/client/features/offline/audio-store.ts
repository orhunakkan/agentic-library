import type { AudiobookFile, PrivateAudiobookPage } from '~/shared/content/private-book'
import {
  AUDIO_CACHE,
  AUDIO_COPY_VERSION,
  AUDIO_FOLDER,
  AUDIO_SUMMARY_HEADER,
  type AudioCopySummary,
  audioCheckKey,
  audioFileName,
  audioKeyOf,
  decodeAudioSummary,
  encodeAudioSummary,
  type OfflineAudiobook,
  offlineAudioUrl,
  parseOfflineAudiobook,
  summaryOfAudio,
} from '~/shared/offline/audio'
import {
  afterRemoval,
  existingCache,
  forgetChecked,
  type OfflineEnv,
  offlineEnv,
  parseCached,
  stampChecked,
} from './store'

const audioCache = (env: OfflineEnv) => existingCache(env, AUDIO_CACHE)

const pathnameOf = (request: Request) => new URL(request.url).pathname

const isNotFound = (error: unknown) => error instanceof DOMException && error.name === 'NotFoundError'

/** The folder of every downloaded audiobook's files, made when `create` says so; null when there's none. */
async function audioRoot(env: OfflineEnv, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  const root = await env.files?.()
  if (!root) return null
  try {
    return await root.getDirectoryHandle(AUDIO_FOLDER, { create })
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/** Audiobook `id`'s folder of files, made when `create` says so; null when there's none. */
async function bookFolder(id: string, env: OfflineEnv, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  const root = await audioRoot(env, create)
  if (!root) return null
  try {
    return await root.getDirectoryHandle(id, { create })
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

async function fileIn(folder: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await folder.getFileHandle(name)).getFile()
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/** The name of the lock a download holds, so a sweep in this tab or another leaves its folder alone. */
const lockName = (id: string) => `folio-audio:${id}`

const webLocks = (): LockManager | null => globalThis.navigator?.locks ?? null

/** Runs `task` holding audiobook `id`'s download lock, where the browser has locks. */
export function holdingAudio<T>(id: string, task: () => Promise<T>): Promise<T> {
  const locks = webLocks()
  return locks ? locks.request(lockName(id), task) : task()
}

async function downloading(): Promise<Set<string>> {
  const held = (await webLocks()?.query())?.held ?? []
  return new Set(held.map((lock) => lock.name ?? ''))
}

export async function listAudioCopies(env: OfflineEnv = offlineEnv()): Promise<AudioCopySummary[]> {
  const cache = await audioCache(env)
  if (!cache) return []
  const copies: AudioCopySummary[] = []
  for (const request of await cache.keys()) {
    const key = audioKeyOf(pathnameOf(request))
    if (key?.kind !== 'copy') continue
    const summary = decodeAudioSummary((await cache.match(request))?.headers.get(AUDIO_SUMMARY_HEADER) ?? null)
    if (summary?.id === key.id) copies.push(summary)
  }
  return copies.sort((a, b) => b.savedAt - a.savedAt)
}

export async function readAudioCopy(id: string, env: OfflineEnv = offlineEnv()): Promise<OfflineAudiobook | null> {
  const response = await (await audioCache(env))?.match(offlineAudioUrl(id))
  const copy = await parseCached(response, parseOfflineAudiobook)
  return copy?.id === id ? copy : null
}

/** File `n` of audiobook `id`, from this device, or null when it isn't here. */
export async function audioFile(id: string, n: number, env: OfflineEnv = offlineEnv()): Promise<File | null> {
  const folder = await bookFolder(id, env, false)
  if (!folder) return null
  return (
    (await fileIn(folder, audioFileName({ n, mediaType: 'audio/mp4' }))) ??
    (await fileIn(folder, audioFileName({ n, mediaType: 'audio/mpeg' })))
  )
}

/**
 * A stream that writes `file` of audiobook `id`, from byte `at`: from the start, or after the bytes already written,
 * which it keeps. The file changes only once the stream closes.
 */
export async function audioWritable(
  id: string,
  file: Pick<AudiobookFile, 'n' | 'mediaType'>,
  at: number,
  env: OfflineEnv = offlineEnv(),
): Promise<FileSystemWritableFileStream> {
  const folder = await bookFolder(id, env, true)
  if (!folder) throw new Error('This browser can’t keep files')
  const handle = await folder.getFileHandle(audioFileName(file), { create: true })
  const writable = await handle.createWritable({ keepExistingData: at > 0 })
  if (at > 0) await writable.seek(at)
  return writable
}

/** The first of `files` that isn't in `folder` whole, at its size; null when every one is. */
async function firstMissing(folder: FileSystemDirectoryHandle, files: readonly AudiobookFile[]) {
  for (const file of files) {
    const kept = await fileIn(folder, audioFileName(file))
    if (kept?.size !== file.bytes) return file
  }
  return null
}

export interface NewAudioCopy {
  id: string
  /** The signed-in reader's username: the copy belongs to that account. */
  account: string
  page: PrivateAudiobookPage
}

/**
 * Writes the copy's entry, once every file of its page is in its folder at its size: the entry is what opens a copy,
 * so a copy whose files aren't all whole is never opened. Throws, writing nothing, while one isn't.
 */
export async function saveAudioCopy(copy: NewAudioCopy, env: OfflineEnv = offlineEnv()): Promise<OfflineAudiobook> {
  if (!env.caches) throw new Error('Cache Storage is not available')
  const { id, account, page } = copy
  const folder = await bookFolder(id, env, false)
  if (!folder) throw new Error(`Audiobook ${id} has no files here`)
  const missing = await firstMissing(folder, page.files)
  if (missing) throw new Error(`Audiobook ${id} is missing ${audioFileName(missing)}`)
  const saved: OfflineAudiobook = {
    v: AUDIO_COPY_VERSION,
    id,
    account,
    page,
    files: page.files,
    bytes: page.files.reduce((sum, file) => sum + file.bytes, 0),
    savedAt: env.now(),
  }
  const cache = await env.caches.open(AUDIO_CACHE)
  await cache.put(
    offlineAudioUrl(id),
    new Response(JSON.stringify(saved), {
      headers: {
        'content-type': 'application/json',
        [AUDIO_SUMMARY_HEADER]: encodeAudioSummary(summaryOfAudio(saved)),
      },
    }),
  )
  stampChecked([audioCheckKey(id)], env)
  return saved
}

/** Deletes audiobook `id`'s keys in the audio cache: its entry and its cover. */
async function removeKeys(cache: Cache | null, id: string) {
  if (!cache) return
  for (const request of await cache.keys()) if (audioKeyOf(pathnameOf(request))?.id === id) await cache.delete(request)
}

async function removeFolder(root: FileSystemDirectoryHandle | null, id: string) {
  try {
    await root?.removeEntry(id, { recursive: true })
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
}

/** Deletes audiobook `id`'s files and entry, without looking at what downloads are left. */
export async function dropAudioCopy(id: string, env: OfflineEnv): Promise<void> {
  await removeKeys(await audioCache(env), id)
  await removeFolder(await audioRoot(env, false), id)
  forgetChecked([audioCheckKey(id)], env)
}

export async function removeAudioCopy(id: string, env: OfflineEnv = offlineEnv()): Promise<void> {
  await dropAudioCopy(id, env)
  await afterRemoval(env)
}

/**
 * Deletes what no whole copy holds: a copy's entry whose files are missing or the wrong size, with its folder; a
 * folder with no entry, unless its download is still going; and a cover with no entry.
 */
export async function sweepAudioOrphans(env: OfflineEnv = offlineEnv()): Promise<void> {
  const root = await audioRoot(env, false)
  if (!env.caches || !(await env.files?.())) return
  const kept = new Set<string>()
  for (const summary of await listAudioCopies(env)) {
    const copy = await readAudioCopy(summary.id, env)
    const folder = await bookFolder(summary.id, env, false)
    if (copy && folder && !(await firstMissing(folder, copy.files))) kept.add(summary.id)
    else await dropAudioCopy(summary.id, env)
  }
  const cache = await audioCache(env)
  for (const request of (await cache?.keys()) ?? []) {
    const key = audioKeyOf(pathnameOf(request))
    if (!key || !kept.has(key.id)) await cache?.delete(request)
  }
  if (root) {
    const busy = await downloading()
    const names: string[] = []
    for await (const [name] of root) names.push(name)
    for (const name of names) if (!kept.has(name) && !busy.has(lockName(name))) await removeFolder(root, name)
  }
  await afterRemoval(env)
}
