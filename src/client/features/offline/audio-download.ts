import { privateBookHref } from '~/shared/content/book-slug'
import type { AudiobookFile, PrivateAudiobookPage } from '~/shared/content/private-book'
import { MB } from '~/shared/import/limits'
import { AUDIO_CACHE, type OfflineAudiobook } from '~/shared/offline/audio'
import { planAppCache, refreshAppCache } from './app-cache'
import { holdingAudio } from './audio-locks'
import { audioWritable, dropAudioCopy, readWholeAudioCopy, saveAudioCopy } from './audio-store'
import {
  askPersistOnce,
  bindFetcher,
  type DownloadOptions,
  defaultStorageManager,
  hasRoom,
  isQuotaError,
} from './download'
import { addFiles, afterRemoval, type OfflineEnv, offlineEnv, saveNav } from './store'

/** From this size a download asks first: a 2 GB audiobook on a phone's data plan shouldn't take one press. */
export const LARGE_AUDIO_BYTES = 500 * MB

/** How many more times one file is asked for after its stream breaks, each time from the bytes already kept. */
export const AUDIO_RETRIES = 3

export type AudioDownloadResult =
  | { result: 'ok'; copy: OfflineAudiobook }
  | { result: 'no_room'; bytes: number }
  | { result: 'failed' }
  | { result: 'cancelled' }
  | { result: 'unavailable' }

export interface AudioDownloadOptions
  extends Pick<DownloadOptions, 'nav' | 'signal' | 'onProgress' | 'fetcher' | 'storageManager'> {
  /** The signed-in reader's username: the copy belongs to that account. */
  account: string
}

/** An answer that asking again won't change, such as a 404, so the file isn't tried again. A 5xx may pass, so it is. */
class Refused extends Error {}

/** A stream that broke partway, with how many bytes the file holds, for the next try to carry on from. */
class Broken extends Error {
  constructor(readonly written: number) {
    super('The stream broke')
  }
}

/** Whether a 206 answer starts at byte `at`, as its `Content-Range` says. */
const startsAt = (response: Response, at: number) =>
  new RegExp(`^bytes ${at}-\\d+/\\d+$`).test(response.headers.get('content-range') ?? '')

interface FileRun {
  id: string
  fetcher: typeof fetch
  signal?: AbortSignal
  env: OfflineEnv
  /** Called with how many bytes the file holds, after each chunk is written. */
  onWritten: (written: number) => void
}

/**
 * Copies `body` chunk by chunk into `writable` starting from `startOffset`, closing cleanly on stream errors so already
 * written bytes remain on disk for the next retry.
 */
async function writeStream(
  body: ReadableStream<Uint8Array>,
  writable: FileSystemWritableFileStream,
  startOffset: number,
  onWritten: (written: number) => void,
): Promise<number> {
  const writer = writable.getWriter()
  const reader = body.getReader()
  let written = startOffset
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      await writer.write(chunk.value)
      written += chunk.value.byteLength
      onWritten(written)
    }
  } catch (error) {
    /** A full disk has errored the stream already, which drops what it wrote. */
    if (isQuotaError(error)) throw error
    await writer.close()
    throw new Broken(written)
  }
  await writer.close()
  return written
}

/**
 * Fetches one try at `file` from byte `at` into its OPFS file, and answers how many bytes the file holds after it. The
 * stream is closed, not aborted, when the answer breaks, so the bytes written are kept for the next try to carry on
 * from. Read and written chunk by chunk, rather than piped, so the count is of bytes on the device.
 */
async function fetchFrom(href: string, file: AudiobookFile, at: number, run: FileRun): Promise<number> {
  const { fetcher, signal, env } = run
  const headers: HeadersInit = at > 0 ? { range: `bytes=${at}-` } : {}
  const response = await fetcher(href, { credentials: 'same-origin', cache: 'no-store', headers, signal })
  if (response.status >= 500) throw new Error(`${href}: ${response.status}`)
  if (response.status !== 200 && (response.status !== 206 || !startsAt(response, at))) {
    throw new Refused(`${href}: ${response.status}`)
  }
  const startOffset = response.status === 200 ? 0 : at
  const body = response.body ?? new ReadableStream<Uint8Array>({ start: (controller) => controller.close() })
  /** A file that can't be carried on from `startOffset`, gone or short, won't be by asking again. */
  const writable = await audioWritable(run.id, file, startOffset, env).catch((error: unknown) => {
    throw startOffset > 0 ? new Refused(String(error)) : error
  })
  return writeStream(body, writable, startOffset, run.onWritten)
}

/** Saves `file` whole, trying again from the bytes kept when its stream breaks, then checks its size. */
async function saveFile(href: string, file: AudiobookFile, run: FileRun): Promise<void> {
  let written = 0
  for (let attempt = 0; ; attempt++) {
    try {
      written = await fetchFrom(href, file, written, run)
      break
    } catch (error) {
      if (run.signal?.aborted || isQuotaError(error) || error instanceof Refused || attempt >= AUDIO_RETRIES)
        throw error
      if (error instanceof Broken) written = error.written
    }
  }
  if (written !== file.bytes) throw new Error(`${href}: ${written} bytes, not ${file.bytes}`)
}

/** Where file `n` of audiobook `id` is served: the address its chapters play from. */
const fileHref = (id: string, n: number) => `${privateBookHref(id)}/audio/${n}`

interface AudioTransferContext {
  account: string
  bytes: number
  caches: CacheStorage
  fetcher: typeof fetch
  manager: DownloadOptions['storageManager']
  nav?: unknown
  onProgress?: (percent: number) => void
  signal?: AbortSignal
  env: OfflineEnv
}

/** Runs the locked download body: reuses an already-finished copy, or streams the cover and audio files into OPFS. */
async function transferAudiobook(
  page: PrivateAudiobookPage,
  context: AudioTransferContext,
): Promise<AudioDownloadResult> {
  const { account, bytes, caches, fetcher, manager, nav, onProgress, signal, env } = context
  /** Another download of this book, in this tab or another, may have kept it whole while this one waited. */
  const kept = await readWholeAudioCopy(page.id, env)
  if (kept?.account === account) {
    onProgress?.(100)
    return { result: 'ok', copy: kept }
  }
  let done = 0
  const report = () => onProgress?.(Math.min(100, Math.floor((done * 100) / Math.max(1, bytes))))
  try {
    onProgress?.(0)
    await askPersistOnce(env, manager)
    await refreshAppCache({ force: true, plan: await planAppCache(env, fetcher), signal, fetcher }, env)
    const cache = await caches.open(AUDIO_CACHE)
    if (page.image) await addFiles(cache, [page.image.src], 1, { signal })
    for (const file of page.files) {
      signal?.throwIfAborted()
      const before = done
      const onWritten = (written: number) => {
        done = before + written
        report()
      }
      await saveFile(fileHref(page.id, file.n), file, { id: page.id, fetcher, signal, env, onWritten })
    }
    signal?.throwIfAborted()
    const copy = await saveAudioCopy({ id: page.id, account, page }, env)
    if (nav !== undefined) await saveNav(nav, env)
    onProgress?.(100)
    return { result: 'ok', copy }
  } catch (error) {
    await dropAudioCopy(page.id, env).catch(() => {})
    if (signal?.aborted) return { result: 'cancelled' }
    if (isQuotaError(error)) return { result: 'no_room', bytes }
    return { result: 'failed' }
  }
}

/**
 * Downloads one of the reader's audiobooks to this browser: the app's files, the cover, each audio file in turn
 * streamed into the Origin Private File System, then the copy's entry. One file at a time keeps the owner's server and
 * the reader's connection steady. A cancel, a failure or a full disk deletes what it wrote.
 */
export async function downloadAudiobook(
  page: PrivateAudiobookPage,
  options: AudioDownloadOptions,
  env: OfflineEnv = offlineEnv(),
): Promise<AudioDownloadResult> {
  const { signal, onProgress, nav, account } = options
  const fetcher = bindFetcher(options.fetcher)
  const manager = options.storageManager === undefined ? defaultStorageManager() : options.storageManager
  const bytes = page.files.reduce((sum, file) => sum + file.bytes, 0)
  if (!env.caches || !(await env.files?.())) return { result: 'unavailable' }
  if (!(await hasRoom(bytes, manager))) return { result: 'no_room', bytes }
  const context: AudioTransferContext = {
    account,
    bytes,
    caches: env.caches,
    fetcher,
    manager,
    nav,
    onProgress,
    signal,
    env,
  }
  let outcome: AudioDownloadResult
  try {
    outcome = await holdingAudio(page.id, () => transferAudiobook(page, context), signal)
  } catch {
    /** Cancelled while it waited for another download of this book to end: it wrote nothing, so has nothing to undo. */
    return { result: 'cancelled' }
  }
  /** Once the lock is let go, so this download no longer counts as one: with nothing else kept, the caches go too. */
  if (outcome.result !== 'ok') await afterRemoval(env).catch(() => {})
  return outcome
}
