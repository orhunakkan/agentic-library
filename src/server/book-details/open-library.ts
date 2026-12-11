import '@tanstack/react-start/server-only'
import { KB, MB } from '../../shared/import/limits.ts'
import { getConfig } from '../config.ts'
import { getDb } from '../db.ts'
import { answerCache, fetchCapped, folioUserAgent, type OutboundProblem } from '../outbound.ts'
import { takeTurn } from '../outbound-turns.ts'
import type { LookupQuery } from './input.ts'
import { MAX_MATCHES, type OpenLibraryMatch, parseSearch, parseWork } from './open-library-parse.ts'

export type OpenLibraryProblem = OutboundProblem
export type OpenLibraryResult<T> = { ok: true; value: T } | { ok: false; problem: OpenLibraryProblem }

export interface OpenLibraryOptions {
  fetch?: typeof fetch
}

const TIMEOUT_MS = 8000
const MAX_JSON_BYTES = 256 * KB
const MAX_IMAGE_BYTES = 1 * MB
const MAX_REDIRECTS = 2
const MAX_WAIT_MS = 5000
const CACHE_MS = 60 * 60_000
const CACHE_MAX = 200

const spacing = () => (getConfig().openLibraryContact ? 334 : 1000)

/**
 * Open Library's answers by URL, for an hour. Two processes: safe: each process may fetch its own copy, and none is
 * kept longer than in one process. Nothing in Folio changes what Open Library answers.
 */
const cache = answerCache(CACHE_MS, CACHE_MAX)

export function resetOpenLibrary(): void {
  cache.clear()
}

/**
 * Waits for this request's turn, shared by every app process (`outbound-turns.ts`), so Open Library sees at most one
 * request a spacing from Folio; false when the turn is over 5 s away.
 */
async function waitTurn(): Promise<boolean> {
  const now = new Date()
  const start = await takeTurn(getDb(), 'open-library', { spacingMs: spacing(), maxWaitMs: MAX_WAIT_MS }, now)
  if (!start) return false
  const wait = start.getTime() - now.getTime()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return true
}

function allowedRedirect(target: URL): boolean {
  const { openLibraryBase, openLibraryCoversBase } = getConfig()
  for (const base of [openLibraryBase, openLibraryCoversBase]) {
    const b = new URL(base)
    if (target.protocol === b.protocol && target.host === b.host) return true
  }
  return target.protocol === 'https:' && (target.hostname === 'archive.org' || target.hostname.endsWith('.archive.org'))
}

async function request(
  url: string,
  accept: string,
  max: number,
  options: OpenLibraryOptions,
): Promise<OpenLibraryResult<Uint8Array>> {
  if (!(await waitTurn())) return { ok: false, problem: 'busy' }
  const answer = await fetchCapped(url, {
    accept,
    maxBytes: max,
    timeoutMs: TIMEOUT_MS,
    redirects: MAX_REDIRECTS,
    allowRedirect: allowedRedirect,
    userAgent: folioUserAgent(getConfig().openLibraryContact),
    log: { label: 'open library', path: (at) => at.pathname },
    fetch: options.fetch,
  })
  return answer.ok ? { ok: true, value: answer.body } : answer
}

async function getJson(url: string, options: OpenLibraryOptions): Promise<OpenLibraryResult<unknown>> {
  const hit = cache.get(url)
  if (hit) return { ok: true, value: hit.value }
  const body = await request(url, 'application/json', MAX_JSON_BYTES, options)
  if (!body.ok) return body
  try {
    const value: unknown = JSON.parse(Buffer.from(body.value).toString('utf8'))
    cache.set(url, value)
    return { ok: true, value }
  } catch {
    return { ok: false, problem: 'unavailable' }
  }
}

export async function search(
  query: LookupQuery,
  options: OpenLibraryOptions = {},
): Promise<OpenLibraryResult<OpenLibraryMatch[]>> {
  const params = new URLSearchParams()
  if (query.by === 'isbn') params.set('q', `isbn:${query.isbn}`)
  else {
    params.set('title', query.title)
    if (query.author) params.set('author', query.author)
  }
  params.set('fields', 'key,title,author_name,first_publish_year,cover_i')
  params.set('limit', String(MAX_MATCHES))
  const answer = await getJson(`${getConfig().openLibraryBase}/search.json?${params}`, options)
  return answer.ok ? { ok: true, value: parseSearch(answer.value) } : answer
}

export async function work(
  id: string,
  options: OpenLibraryOptions = {},
): Promise<OpenLibraryResult<{ description: string | null }>> {
  const answer = await getJson(`${getConfig().openLibraryBase}/works/${id}.json`, options)
  return answer.ok ? { ok: true, value: parseWork(answer.value) } : answer
}

export function cover(coverId: number, options: OpenLibraryOptions = {}): Promise<OpenLibraryResult<Uint8Array>> {
  return request(
    `${getConfig().openLibraryCoversBase}/b/id/${coverId}-L.jpg?default=false`,
    'image/*',
    MAX_IMAGE_BYTES,
    options,
  )
}

export const thumbUrl = (coverId: number) => `${getConfig().openLibraryCoversBase}/b/id/${coverId}-M.jpg`
