import { askPersistOnce, defaultStorageManager, hasRoom } from '~/client/features/offline/download'
import {
  ENGINE_BYTES,
  FOLIO_VOICES,
  type FolioVoice,
  filesFreedBy,
  VOICES_CACHE,
  voiceFiles,
} from '~/shared/read-aloud/folio-voices'

export { VOICES_CACHE }

export type DownloadOutcome = 'ok' | 'no_room' | 'failed' | 'cancelled'

export interface VoiceStoreDeps {
  caches: CacheStorage | null
  fetcher?: typeof fetch
  storage: Storage | null
  storageManager?: Pick<StorageManager, 'estimate' | 'persist'> | null
  engineUrls: readonly string[]
}

export interface VoiceStore {
  status: (voice: FolioVoice) => Promise<'ready' | 'absent'>
  downloaded: () => Promise<FolioVoice[]>
  download: (voice: FolioVoice, onProgress: (percent: number) => void, signal?: AbortSignal) => Promise<DownloadOutcome>
  remove: (voices: readonly FolioVoice[]) => Promise<void>
  ensureEngine: () => Promise<void>
  engineUrls: () => readonly string[]
}

class Cancelled extends Error {}
class NoRoom extends Error {}

const isQuota = (error: unknown) =>
  (error as { name?: unknown } | null)?.name === 'QuotaExceededError' ||
  (error as { code?: unknown } | null)?.code === 22

const pathOf = (request: Request) => new URL(request.url).pathname

async function filterAsync<T>(items: readonly T[], keep: (item: T) => Promise<boolean>): Promise<T[]> {
  const flags = await Promise.all(items.map(keep))
  return items.filter((_, i) => flags[i])
}

async function fetchToCache(
  fetcher: typeof fetch,
  cache: Cache,
  url: string,
  onBytes: (count: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetcher(url, { credentials: 'same-origin', signal })
  if (response.status !== 200 || !response.body) throw new Error(`${url}: ${response.status}`)
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  for (;;) {
    if (signal?.aborted) throw new Cancelled()
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value as Uint8Array<ArrayBuffer>)
    onBytes(value.byteLength)
  }
  const type = response.headers.get('content-type') ?? 'application/octet-stream'
  try {
    await cache.put(url, new Response(new Blob(chunks, { type }), { headers: { 'content-type': type } }))
  } catch (error) {
    throw isQuota(error) ? new NoRoom() : error
  }
}

function outcomeForError(error: unknown, signal?: AbortSignal): DownloadOutcome {
  if (error instanceof Cancelled || signal?.aborted) return 'cancelled'
  if (error instanceof NoRoom || isQuota(error)) return 'no_room'
  return 'failed'
}

export function createVoiceStore(deps: VoiceStoreDeps): VoiceStore {
  const fetcher = deps.fetcher ?? ((input, init) => fetch(input, init))
  const manager = deps.storageManager === undefined ? defaultStorageManager() : deps.storageManager

  const existing = async () => {
    try {
      if (!deps.caches || !(await deps.caches.has(VOICES_CACHE))) return null
      return await deps.caches.open(VOICES_CACHE)
    } catch {
      return null
    }
  }

  const has = async (cache: Cache, url: string) => (await cache.match(url)) !== undefined

  const status = async (voice: FolioVoice): Promise<'ready' | 'absent'> => {
    const cache = await existing()
    if (!cache) return 'absent'
    for (const { url } of voiceFiles(voice)) if (!(await has(cache, url))) return 'absent'
    return 'ready'
  }

  const downloaded = () => filterAsync(FOLIO_VOICES, async (voice) => (await status(voice)) === 'ready')

  const missingEngine = (cache: Cache | null) =>
    cache
      ? filterAsync(deps.engineUrls, async (url) => !(await has(cache, url)))
      : Promise.resolve([...deps.engineUrls])

  const missingFilesFor = async (cache: Cache | null, voice: FolioVoice) => {
    const files = voiceFiles(voice)
    return cache ? filterAsync(files, async ({ url }) => !(await has(cache, url))) : [...files]
  }

  const deleteUrls = async (cache: Cache, urls: readonly string[]) => {
    for (const url of urls) await cache.delete(url).catch(() => false)
  }

  const download: VoiceStore['download'] = async (voice, onProgress, signal) => {
    if (!deps.caches) return 'failed'
    const currentCache = await existing()
    const engine = await missingEngine(currentCache)
    const missingVoiceFiles = await missingFilesFor(currentCache, voice)
    const total = missingVoiceFiles.reduce((sum, item) => sum + item.file.bytes, 0) + (engine.length ? ENGINE_BYTES : 0)
    if (!(await hasRoom(total, manager))) return 'no_room'
    await askPersistOnce({ storage: deps.storage }, manager)
    const saved: string[] = []
    let cache: Cache | null = null
    let received = 0
    const reportBytes = (count: number) => {
      received += count
      onProgress(total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : 99)
    }
    onProgress(0)
    try {
      cache = await deps.caches.open(VOICES_CACHE)
      const urls = [...engine, ...missingVoiceFiles.map((item) => item.url)]
      for (const url of urls) {
        if (signal?.aborted) throw new Cancelled()
        await fetchToCache(fetcher, cache, url, reportBytes, signal)
        saved.push(url)
      }
      onProgress(100)
      return 'ok'
    } catch (error) {
      if (cache) await deleteUrls(cache, saved)
      return outcomeForError(error, signal)
    }
  }

  return {
    status,
    downloaded,
    download,
    remove: async (voices) => {
      const cache = await existing()
      if (!cache) return
      await deleteUrls(
        cache,
        filesFreedBy(voices, await downloaded()).map(({ url }) => url),
      )
      if ((await downloaded()).length === 0) await deps.caches?.delete(VOICES_CACHE)
    },
    ensureEngine: async () => {
      const cache = await existing()
      if (!cache || (await downloaded()).length === 0) return
      for (const url of await missingEngine(cache)) await fetchToCache(fetcher, cache, url, () => {}).catch(() => {})
      const current = new Set(deps.engineUrls)
      for (const request of await cache.keys()) {
        const path = pathOf(request)
        if (path.startsWith('/assets/') && !current.has(path)) await cache.delete(request)
      }
    },
    engineUrls: () => deps.engineUrls,
  }
}
