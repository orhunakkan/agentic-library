import '@tanstack/react-start/server-only'
import { KB, MB } from '../../shared/import/limits.ts'
import { lookupAuthor } from '../../shared/import/same-book.ts'
import { getConfig } from '../config.ts'
import { getDb } from '../db.ts'
import { answerCache, type Fetched, fetchCapped, folioUserAgent, type SiteOptions } from '../outbound.ts'
import { waitTurn } from '../outbound-turns.ts'
import { type GoogleVolume, isCoverUrl, parseVolume, parseVolumes } from './google-books-parse.ts'
import { MAX_MATCHES } from './open-library-parse.ts'

const TIMEOUT_MS = 8000
const MAX_JSON_BYTES = 256 * KB
const MAX_IMAGE_BYTES = 1 * MB
const MAX_REDIRECTS = 2
/** One request a second for every reader together, as Open Library is asked without a contact. */
const SPACING = { spacingMs: 1000, maxWaitMs: 5000 }
const VOLUME_FIELDS =
  'id,volumeInfo(title,subtitle,authors,publisher,publishedDate,description,imageLinks,industryIdentifiers,language)'

/**
 * Google Books' answers by path and query, without the key, for an hour. Two processes: safe: each process may fetch
 * its own copy, and none is kept longer than in one process. Nothing in Folio changes what Google Books answers.
 */
const cache = answerCache(60 * 60_000, 200)

export function resetGoogleBooks(): void {
  cache.clear()
}

async function request(url: URL, accept: string, maxBytes: number, options: SiteOptions): Promise<Fetched<Uint8Array>> {
  if (options.signal?.aborted) return { ok: false, problem: 'unavailable' }
  /** A turn shared by every app process, so Google sees at most one request a spacing from Folio. */
  if (!(await waitTurn(getDb(), 'google-books', SPACING))) return { ok: false, problem: 'busy' }
  const answer = await fetchCapped(url.href, {
    accept,
    maxBytes,
    timeoutMs: TIMEOUT_MS,
    redirects: MAX_REDIRECTS,
    allowRedirect: isCoverUrl,
    userAgent: folioUserAgent(),
    /** The path alone: the query holds the key. */
    log: { label: 'google books', path: (at) => at.pathname },
    fetch: options.fetch,
    signal: options.signal,
  })
  return answer.ok ? { ok: true, value: answer.body } : answer
}

/** The API's answer at `path`, or null, with nothing asked, when the operator set no key. */
async function getJson(
  path: string,
  params: Record<string, string>,
  options: SiteOptions,
): Promise<Fetched<unknown> | null> {
  const { googleBooksApiKey, googleBooksBase } = getConfig()
  if (!googleBooksApiKey) return null
  const asked = `${path}?${new URLSearchParams(params)}`
  const hit = cache.get(asked)
  if (hit) return { ok: true, value: hit.value }
  const url = new URL(`${googleBooksBase}${asked}`)
  url.searchParams.set('key', googleBooksApiKey)
  const body = await request(url, 'application/json', MAX_JSON_BYTES, options)
  if (!body.ok) return body
  try {
    const value: unknown = JSON.parse(Buffer.from(body.value).toString('utf8'))
    cache.set(asked, value)
    return { ok: true, value }
  } catch {
    return { ok: false, problem: 'unavailable' }
  }
}

/** The volumes a search by `params` finds, or null, with nothing asked, when the operator set no key. */
async function searchVolumes(
  params: Record<string, string>,
  options: SiteOptions,
): Promise<Fetched<GoogleVolume[]> | null> {
  const answer = await getJson(
    '/volumes',
    { ...params, maxResults: String(MAX_MATCHES), fields: `items(${VOLUME_FIELDS})` },
    options,
  )
  return answer?.ok ? { ok: true, value: parseVolumes(answer.value) } : answer
}

/** The volumes Google Books finds for an ISBN, which may be other books, or null when the operator set no key. */
export async function searchIsbn(isbn: string, options: SiteOptions = {}): Promise<Fetched<GoogleVolume[]> | null> {
  return searchVolumes({ q: `isbn:${isbn}` }, options)
}

/**
 * The volumes Google Books finds for a title and, unless it is empty, an author, or null when the operator set no key.
 * Each is asked for as a phrase, so quotation marks are taken out of both, and one author is named.
 */
export async function searchTitle(
  title: string,
  author: string,
  options: SiteOptions = {},
): Promise<Fetched<GoogleVolume[]> | null> {
  const phrase = (text: string) =>
    `"${text
      .replace(/["“”„]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()}"`
  const name = lookupAuthor(author)
  const query = name ? `intitle:${phrase(title)} inauthor:${phrase(name)}` : `intitle:${phrase(title)}`
  return searchVolumes({ q: query, printType: 'books' }, options)
}

/** One volume by its id; unavailable when the operator set no key. */
export async function volumeById(id: string, options: SiteOptions = {}): Promise<Fetched<GoogleVolume>> {
  const answer = await getJson(`/volumes/${id}`, { fields: VOLUME_FIELDS }, options)
  if (answer && !answer.ok) return answer
  const volume = answer && parseVolume(answer.value)
  return volume ? { ok: true, value: volume } : { ok: false, problem: 'unavailable' }
}

/** The cover at a volume's `thumb`. */
export const googleCover = (thumb: string, options: SiteOptions = {}): Promise<Fetched<Uint8Array>> =>
  request(new URL(thumb), 'image/*', MAX_IMAGE_BYTES, options)
