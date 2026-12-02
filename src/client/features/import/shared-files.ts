import { type OfflineEnv, offlineEnv } from '~/client/features/offline/store'
import {
  SHARE_CACHE,
  SHARE_MAX_AGE_MS,
  SHARE_NAME_HEADER,
  SHARE_SAVED_HEADER,
  sharedFileUrl,
  sharedLinkUrl,
  sharedPrefix,
} from '~/shared/share/stash'
import { isUuid } from '~/shared/uuid'

type ShareEnv = Pick<OfflineEnv, 'caches' | 'now'>

/** The name a shared file gets when the one stored with it can't be read. */
const FALLBACK_NAME = 'shared-book'

function fileName(stored: string | null): string {
  try {
    return decodeURIComponent(stored ?? '') || FALLBACK_NAME
  } catch {
    return FALLBACK_NAME
  }
}

const isFresh = (response: Response | undefined, now: number) => {
  const savedAt = Number(response?.headers.get(SHARE_SAVED_HEADER))
  return Number.isFinite(savedAt) && savedAt > 0 && now - savedAt <= SHARE_MAX_AGE_MS
}

async function shareCache(env: ShareEnv): Promise<Cache | null> {
  if (!env.caches || !(await env.caches.has(SHARE_CACHE))) return null
  return env.caches.open(SHARE_CACHE)
}

/** Deletes every entry older than SHARE_MAX_AGE_MS, and every entry of share `id` when one is given. */
async function sweep(cache: Cache, now: number, id?: string): Promise<void> {
  for (const request of await cache.keys()) {
    const mine = id !== undefined && new URL(request.url).pathname.startsWith(sharedPrefix(id))
    if (mine || !isFresh(await cache.match(request), now)) await cache.delete(request)
  }
}

/**
 * The entry at `path` of share `id`, if it is still fresh. Taking it deletes the share's entries whatever it finds,
 * and sweeps every share older than SHARE_MAX_AGE_MS, so a share is kept only until it is opened, or for an hour.
 */
async function takeShare(id: string, path: (id: string) => string, env: ShareEnv): Promise<Response | null> {
  if (!isUuid(id)) return null
  const cache = await shareCache(env)
  if (!cache) return null
  const now = env.now()
  const stored = await cache.match(path(id))
  /** Read before the sweep deletes it. */
  const kept = stored && isFresh(stored, now) ? new Response(await stored.blob(), { headers: stored.headers }) : null
  await sweep(cache, now, id)
  return kept
}

/** The book file shared to Folio as share `id`, as the service worker stored it, or null when it isn't there any more. */
export async function takeSharedFile(id: string, env: ShareEnv = offlineEnv()): Promise<File | null> {
  const stored = await takeShare(id, (shareId) => sharedFileUrl(shareId, 0), env)
  if (!stored) return null
  return new File([await stored.blob()], fileName(stored.headers.get(SHARE_NAME_HEADER)), {
    type: stored.headers.get('content-type') ?? '',
  })
}

/**
 * True, once, when link share `id` carries the service worker's mark, so it really came from the share sheet and may
 * be saved without a click. A link from another site has no mark.
 */
export async function takeSharedLink(id: string, env: ShareEnv = offlineEnv()): Promise<boolean> {
  return (await takeShare(id, sharedLinkUrl, env)) !== null
}

/** Deletes every share older than SHARE_MAX_AGE_MS, which the reader never opened. Every page load calls it. */
export async function sweepSharedFiles(env: ShareEnv = offlineEnv()): Promise<void> {
  const cache = await shareCache(env)
  if (cache) await sweep(cache, env.now())
}
