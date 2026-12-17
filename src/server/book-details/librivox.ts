import '@tanstack/react-start/server-only'
import { KB, MB } from '../../shared/import/limits.ts'
import { lookupTitle } from '../../shared/import/same-book.ts'
import { getConfig } from '../config.ts'
import { getDb } from '../db.ts'
import { answerCache, type Fetched, fetchCapped, folioUserAgent, type SiteOptions } from '../outbound.ts'
import { waitTurn } from '../outbound-turns.ts'
import { isArchiveUrl, type LibrivoxBook, parseAudiobooks } from './librivox-parse.ts'

const TIMEOUT_MS = 8000
const MAX_JSON_BYTES = 256 * KB
const MAX_IMAGE_BYTES = 1 * MB
const MAX_REDIRECTS = 2
/** One request a second for every reader together, to LibriVox and to archive.org, which has its covers. */
const SPACING = { spacingMs: 1000, maxWaitMs: 5000 }
const FIELDS = '{id,title,description,copyright_year,totaltimesecs,authors,url_librivox,coverart_jpg}'

/**
 * LibriVox's answers by URL, for an hour. Two processes: safe: each process may fetch its own copy, and none is kept
 * longer than in one process. Nothing in Folio changes what LibriVox answers.
 */
const cache = answerCache(60 * 60_000, 200)

export function resetLibrivox(): void {
  cache.clear()
}

async function request(url: URL, accept: string, maxBytes: number, options: SiteOptions): Promise<Fetched<Uint8Array>> {
  if (options.signal?.aborted) return { ok: false, problem: 'unavailable' }
  /** A turn shared by every app process, so LibriVox sees at most one request a spacing from Folio. */
  if (!(await waitTurn(getDb(), 'librivox', SPACING))) return { ok: false, problem: 'busy' }
  const answer = await fetchCapped(url.href, {
    accept,
    maxBytes,
    timeoutMs: TIMEOUT_MS,
    redirects: MAX_REDIRECTS,
    allowRedirect: isArchiveUrl,
    userAgent: folioUserAgent(),
    /** Neither the query of a search nor the path of a cover, which both name the book. */
    log: { label: 'librivox', path: (at) => (isArchiveUrl(at) ? '/:cover' : at.pathname) },
    fetch: options.fetch,
    signal: options.signal,
  })
  return answer.ok ? { ok: true, value: answer.body } : answer
}

/** A title as LibriVox writes one: with no article before it, and with straight quotes, or it finds nothing. */
const asLibrivoxTitle = (title: string) =>
  lookupTitle(title)
    .replace(/^(?:the|an?)\s+(?=\S)/i, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')

/** LibriVox's recordings whose titles start as this one does. It answers 404 when it has none. */
export async function searchLibrivox(title: string, options: SiteOptions = {}): Promise<Fetched<LibrivoxBook[]>> {
  const url = new URL(`${getConfig().librivoxBase}/api/feed/audiobooks`)
  url.search = new URLSearchParams({
    title: `^${asLibrivoxTitle(title)}`,
    format: 'json',
    coverart: '1',
    limit: '50',
    fields: FIELDS,
  }).toString()
  const hit = cache.get(url.href)
  if (hit) return { ok: true, value: parseAudiobooks(hit.value) }
  const body = await request(url, 'application/json', MAX_JSON_BYTES, options)
  if (!body.ok && body.problem !== 'not-found') return body
  try {
    const value: unknown = body.ok ? JSON.parse(Buffer.from(body.value).toString('utf8')) : null
    cache.set(url.href, value)
    return { ok: true, value: parseAudiobooks(value) }
  } catch {
    return { ok: false, problem: 'unavailable' }
  }
}

/** The cover at `address`, which must be on archive.org, as must every address it redirects to. */
export async function librivoxCover(address: string, options: SiteOptions = {}): Promise<Fetched<Uint8Array>> {
  const url = URL.parse(address)
  if (!url || !isArchiveUrl(url)) return { ok: false, problem: 'unavailable' }
  return request(url, 'image/*', MAX_IMAGE_BYTES, options)
}
