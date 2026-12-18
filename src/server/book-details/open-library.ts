import '@tanstack/react-start/server-only'
import { getConfig } from '../config.ts'
import { answerCache, type Fetched, folioUserAgent, type SiteOptions } from '../outbound.ts'
import { fetchCachedJson, fetchSpaced, OUTBOUND_MAX_IMAGE_BYTES, type SpacedSite } from '../outbound-turns.ts'
import type { LookupQuery } from './input.ts'
import { MAX_MATCHES, type OpenLibraryMatch, parseSearch, parseWork } from './open-library-parse.ts'

const MAX_WAIT_MS = 5000
const CACHE_MS = 60 * 60_000
const CACHE_MAX = 200

/** The series fields aren't in Open Library's docs, only in its code, so an answer may come without them. */
const SEARCH_FIELDS = [
  'key,title,subtitle,author_name,author_alternative_name,first_publish_year,cover_i,series_name,series_position',
  'editions,editions.title,editions.subtitle,editions.publisher,editions.isbn',
].join()

const spacing = () => (getConfig().openLibraryContact ? 334 : 1000)

/**
 * Open Library's answers by URL, for an hour. Two processes: safe: each process may fetch its own copy, and none is
 * kept longer than in one process. Nothing in Folio changes what Open Library answers.
 */
const cache = answerCache(CACHE_MS, CACHE_MAX)

export function resetOpenLibrary(): void {
  cache.clear()
}

function allowedRedirect(target: URL): boolean {
  const { openLibraryBase, openLibraryCoversBase } = getConfig()
  for (const base of [openLibraryBase, openLibraryCoversBase]) {
    const b = new URL(base)
    if (target.protocol === b.protocol && target.host === b.host) return true
  }
  return target.protocol === 'https:' && (target.hostname === 'archive.org' || target.hostname.endsWith('.archive.org'))
}

const SITE: SpacedSite = {
  service: 'open-library',
  spacing: () => ({ spacingMs: spacing(), maxWaitMs: MAX_WAIT_MS }),
  allowRedirect: allowedRedirect,
  userAgent: () => folioUserAgent(getConfig().openLibraryContact),
  log: { label: 'open library', path: (at) => at.pathname },
}

export async function search(query: LookupQuery, options: SiteOptions = {}): Promise<Fetched<OpenLibraryMatch[]>> {
  const params = new URLSearchParams()
  if (query.by === 'isbn') params.set('q', `isbn:${query.isbn}`)
  else {
    params.set('title', query.title)
    if (query.author) params.set('author', query.author)
  }
  params.set('fields', SEARCH_FIELDS)
  params.set('limit', String(MAX_MATCHES))
  const answer = await fetchCachedJson(SITE, cache, `${getConfig().openLibraryBase}/search.json?${params}`, options)
  return answer.ok ? { ok: true, value: parseSearch(answer.value) } : answer
}

export async function work(id: string, options: SiteOptions = {}): Promise<Fetched<{ description: string | null }>> {
  const answer = await fetchCachedJson(SITE, cache, `${getConfig().openLibraryBase}/works/${id}.json`, options)
  return answer.ok ? { ok: true, value: parseWork(answer.value) } : answer
}

export function cover(coverId: number, options: SiteOptions = {}): Promise<Fetched<Uint8Array>> {
  return fetchSpaced(
    SITE,
    `${getConfig().openLibraryCoversBase}/b/id/${coverId}-L.jpg?default=false`,
    { accept: 'image/*', maxBytes: OUTBOUND_MAX_IMAGE_BYTES },
    options,
  )
}

export const thumbUrl = (coverId: number) => `${getConfig().openLibraryCoversBase}/b/id/${coverId}-M.jpg`
