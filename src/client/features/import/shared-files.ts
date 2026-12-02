import { type OfflineEnv, offlineEnv } from '~/client/features/offline/store'
import {
  SHARE_CACHE,
  SHARE_MAX_AGE_MS,
  SHARE_NAME_HEADER,
  SHARE_SAVED_HEADER,
  sharedFileUrl,
  sharedPrefix,
} from '~/shared/share/stash'
import { isUuid } from '~/shared/uuid'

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

/**
 * The book file shared to Folio as share `id`, as the service worker stored it, or null when it isn't there any
 * more. It deletes the share's entries whatever it finds, and sweeps every share older than SHARE_MAX_AGE_MS, so a
 * shared file is kept only until it is opened, or for an hour.
 */
export async function takeSharedFile(
  id: string,
  env: Pick<OfflineEnv, 'caches' | 'now'> = offlineEnv(),
): Promise<File | null> {
  if (!isUuid(id) || !env.caches || !(await env.caches.has(SHARE_CACHE))) return null
  const cache = await env.caches.open(SHARE_CACHE)
  const now = env.now()
  const stored = await cache.match(sharedFileUrl(id, 0))
  const file =
    stored && isFresh(stored, now)
      ? new File([await stored.blob()], fileName(stored.headers.get(SHARE_NAME_HEADER)), {
          type: stored.headers.get('content-type') ?? '',
        })
      : null
  for (const request of await cache.keys()) {
    const mine = new URL(request.url).pathname.startsWith(sharedPrefix(id))
    if (mine || !isFresh(await cache.match(request), now)) await cache.delete(request)
  }
  return file
}
