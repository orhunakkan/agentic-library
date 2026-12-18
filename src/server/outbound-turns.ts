import '@tanstack/react-start/server-only'
import { KB, MB } from '../shared/import/limits.ts'
import { type Db, getDb } from './db.ts'
import {
  type answerCache,
  type Fetched,
  fetchCapped,
  folioUserAgent,
  type OutboundOptions,
  type SiteOptions,
} from './outbound.ts'

/** The sites Folio spaces its requests to, by the row each has in `outbound_turns`. */
export type OutboundService = 'open-library' | 'google-books' | 'librivox' | 'gutenberg'

export interface Spacing {
  /** The time between two requests' starts. */
  spacingMs: number
  /** The longest a request waits for its turn before it is answered busy instead. */
  maxWaitMs: number
}

/**
 * Takes the next turn to send a request to `service`, and answers when it starts, or null when that would be more than
 * `maxWaitMs` away. Kept in Postgres, so every app process takes from the same turns and the site sees one request a
 * spacing whichever sends it (#154). One upsert reads and moves the next start under the row's lock.
 */
export async function takeTurn(db: Db, service: OutboundService, spacing: Spacing, now = new Date()) {
  const rows = await db<{ start: Date }[]>`
    insert into outbound_turns as turn (service, next_start)
    values (${service}, ${now}::timestamptz + make_interval(secs => ${spacing.spacingMs / 1000}))
    on conflict (service) do update
      set next_start = greatest(${now}::timestamptz, turn.next_start) + make_interval(secs => ${spacing.spacingMs / 1000})
      where greatest(${now}::timestamptz, turn.next_start) <= ${now}::timestamptz + make_interval(secs => ${spacing.maxWaitMs / 1000})
    returning next_start - make_interval(secs => ${spacing.spacingMs / 1000}) as start`
  return rows[0]?.start ?? null
}

/**
 * Takes the next turn to send a request to `service` and waits until it starts; false, without waiting, when it is
 * more than `maxWaitMs` away.
 */
export async function waitTurn(db: Db, service: OutboundService, spacing: Spacing): Promise<boolean> {
  const now = new Date()
  const start = await takeTurn(db, service, spacing, now)
  if (!start) return false
  const wait = start.getTime() - now.getTime()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return true
}

export const OUTBOUND_TIMEOUT_MS = 8000
export const OUTBOUND_MAX_JSON_BYTES = 256 * KB
export const OUTBOUND_MAX_IMAGE_BYTES = 1 * MB
export const OUTBOUND_MAX_REDIRECTS = 2
export const DEFAULT_SPACING: Spacing = { spacingMs: 1000, maxWaitMs: 5000 }

export type AnswerCache = ReturnType<typeof answerCache>

export interface SpacedSite {
  service: OutboundService
  spacing?: () => Spacing
  allowRedirect: OutboundOptions['allowRedirect']
  userAgent?: () => string
  log: OutboundOptions['log']
}

/**
 * Fetches `url` once this site's shared turn arrives, applying the standard outbound timeout, redirect and size caps.
 * Aborted signals fail immediately without taking a turn.
 */
export async function fetchSpaced(
  site: SpacedSite,
  url: string | URL,
  { accept, maxBytes }: { accept: string; maxBytes: number },
  options: SiteOptions,
): Promise<Fetched<Uint8Array>> {
  if (options.signal?.aborted) return { ok: false, problem: 'unavailable' }
  const spacing = site.spacing ? site.spacing() : DEFAULT_SPACING
  /** A turn shared by every app process, so the site sees at most one request a spacing from Folio. */
  if (!(await waitTurn(getDb(), site.service, spacing))) return { ok: false, problem: 'busy' }
  const answer = await fetchCapped(typeof url === 'string' ? url : url.href, {
    accept,
    maxBytes,
    timeoutMs: OUTBOUND_TIMEOUT_MS,
    redirects: OUTBOUND_MAX_REDIRECTS,
    allowRedirect: site.allowRedirect,
    userAgent: site.userAgent ? site.userAgent() : folioUserAgent(),
    log: site.log,
    fetch: options.fetch,
    signal: options.signal,
  })
  return answer.ok ? { ok: true, value: answer.body } : answer
}

export interface CachedJsonOptions extends SiteOptions {
  /** Cache key when it differs from the fetched URL (for instance, omitting an API key query parameter). */
  cacheKey?: string
  /** When set, caches HTTP 404 (`not-found`) as this value instead of returning an uncached failure. */
  notFoundValue?: unknown
}

/**
 * Reads JSON from `url` through `cache` and `fetchSpaced`, caching parsed values by `cacheKey` (or the URL).
 * Returns `{ ok: false, problem: 'unavailable' }` if the response body is not valid JSON.
 */
export async function fetchCachedJson(
  site: SpacedSite,
  cache: AnswerCache,
  url: string | URL,
  options: CachedJsonOptions,
): Promise<Fetched<unknown>> {
  const href = typeof url === 'string' ? url : url.href
  const key = options.cacheKey ?? href
  const hit = cache.get(key)
  if (hit) return { ok: true, value: hit.value }
  const body = await fetchSpaced(site, href, { accept: 'application/json', maxBytes: OUTBOUND_MAX_JSON_BYTES }, options)
  if (!body.ok) {
    if (body.problem === 'not-found' && options.notFoundValue !== undefined) {
      cache.set(key, options.notFoundValue)
      return { ok: true, value: options.notFoundValue }
    }
    return body
  }
  try {
    const value: unknown = JSON.parse(Buffer.from(body.value).toString('utf8'))
    cache.set(key, value)
    return { ok: true, value }
  } catch {
    return { ok: false, problem: 'unavailable' }
  }
}
