import '@tanstack/react-start/server-only'
import type { GutenbergSearchAnswer } from '../../shared/gutenberg/contract.ts'
import { MB } from '../../shared/import/limits.ts'
import { getConfig } from '../config.ts'
import { getDb } from '../db.ts'
import { answerCache, fetchCapped, folioUserAgent, type OutboundProblem } from '../outbound.ts'
import { takeTurn } from '../outbound-turns.ts'
import { parseSearch } from './opds.ts'

/**
 * Project Gutenberg, searched and downloaded from on a reader's click. Gutenberg's site is for people and blocks
 * addresses it takes for robots, so requests start one at a time across the server, a second apart, and searches are
 * kept for an hour.
 */

export type GutenbergResult<T> = { ok: true; value: T } | { ok: false; problem: OutboundProblem }

export interface GutenbergOptions {
  fetch?: typeof fetch
  /** The reader's request, so a reader who leaves stops the request to Gutenberg. */
  signal?: AbortSignal
}

/** Results on one page of Gutenberg's search feed. */
export const PAGE_SIZE = 25
export const MAX_EPUB_BYTES = 50 * MB

const SEARCH_BYTES = 1 * MB
const SEARCH_TIMEOUT_MS = 8000
const EPUB_TIMEOUT_MS = 60_000
const EPUB_REDIRECTS = 3
const SPACING_MS = 1000
const MAX_WAIT_MS = 5000
const CACHE_MS = 60 * 60_000
const CACHE_MAX = 200
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]

/**
 * Project Gutenberg's answers by URL, for an hour. Two processes: safe: each process may fetch its own copy, and none
 * is kept longer than in one process. Nothing in Folio changes what Project Gutenberg answers.
 */
const cache = answerCache(CACHE_MS, CACHE_MAX)

export function resetGutenberg(): void {
  cache.clear()
}

/**
 * Waits for this request's turn, shared by every app process (`outbound-turns.ts`), so Gutenberg sees at most one
 * request a second from Folio; false when the turn is over 5 s away.
 */
async function waitTurn(): Promise<boolean> {
  const now = new Date()
  const start = await takeTurn(getDb(), 'gutenberg', { spacingMs: SPACING_MS, maxWaitMs: MAX_WAIT_MS }, now)
  if (!start) return false
  const wait = start.getTime() - now.getTime()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return true
}

/** Gutenberg's own base; null when FREE_BOOKS=off, in which case the endpoints never call here. */
const gutenbergBase = () => getConfig().gutenbergBase

/** Only to the base's own protocol and host, as Gutenberg sends a download to its file cache. */
function sameHost(base: string) {
  const own = new URL(base)
  return (target: URL) => target.protocol === own.protocol && target.host === own.host
}

async function request(
  base: string,
  path: string,
  how: { accept: string; maxBytes: number; timeoutMs: number; redirects: number },
  options: GutenbergOptions,
): Promise<GutenbergResult<Uint8Array<ArrayBuffer>>> {
  if (!(await waitTurn())) return { ok: false, problem: 'busy' }
  const answer = await fetchCapped(`${base}${path}`, {
    ...how,
    allowRedirect: sameHost(base),
    userAgent: folioUserAgent(),
    log: { label: 'project gutenberg', path: (at) => at.pathname },
    fetch: options.fetch,
    signal: options.signal,
  })
  return answer.ok ? { ok: true, value: answer.body } : answer
}

/** One page of Gutenberg's search for `query`, from page 1. */
export async function searchBooks(
  query: string,
  page: number,
  options: GutenbergOptions = {},
): Promise<GutenbergResult<GutenbergSearchAnswer>> {
  const base = gutenbergBase()
  if (!base) return { ok: false, problem: 'not-found' }
  const params = new URLSearchParams({ query, start_index: String(1 + (page - 1) * PAGE_SIZE) })
  const path = `/ebooks/search.opds/?${params}`
  const hit = cache.get(path)
  if (typeof hit?.value === 'string') return { ok: true, value: parseSearch(hit.value) }
  const how = { accept: 'application/atom+xml', maxBytes: SEARCH_BYTES, timeoutMs: SEARCH_TIMEOUT_MS, redirects: 0 }
  const answer = await request(base, path, how, options)
  if (!answer.ok) return answer
  const xml = Buffer.from(answer.value).toString('utf8')
  /** A page that isn't a feed, such as a notice that the server was taken for a robot. */
  if (!/<feed[\s>]/.test(xml)) return { ok: false, problem: 'unavailable' }
  cache.set(path, xml)
  return { ok: true, value: parseSearch(xml) }
}

/** Book `id` as Gutenberg's EPUB 3 with pictures; any answer that isn't a ZIP file is `unavailable`. */
export async function fetchEpub(
  id: number,
  options: GutenbergOptions = {},
): Promise<GutenbergResult<Uint8Array<ArrayBuffer>>> {
  const base = gutenbergBase()
  if (!base) return { ok: false, problem: 'not-found' }
  const how = {
    accept: 'application/epub+zip',
    maxBytes: MAX_EPUB_BYTES,
    timeoutMs: EPUB_TIMEOUT_MS,
    redirects: EPUB_REDIRECTS,
  }
  const answer = await request(base, `/ebooks/${id}.epub3.images`, how, options)
  if (!answer.ok) return answer
  const isZip = ZIP_MAGIC.every((byte, i) => answer.value[i] === byte)
  return isZip ? answer : { ok: false, problem: 'unavailable' }
}
