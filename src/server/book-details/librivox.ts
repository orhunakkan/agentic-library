import '@tanstack/react-start/server-only'
import { lookupTitle } from '../../shared/import/same-book.ts'
import { getConfig } from '../config.ts'
import { answerCache, type Fetched, type SiteOptions } from '../outbound.ts'
import { fetchCachedJson, fetchSpaced, OUTBOUND_MAX_IMAGE_BYTES, type SpacedSite } from '../outbound-turns.ts'
import { isArchiveUrl, type LibrivoxBook, parseAudiobooks } from './librivox-parse.ts'

const FIELDS = '{id,title,description,copyright_year,totaltimesecs,authors,url_librivox,coverart_jpg}'

/** One request a second for every reader together, to LibriVox and to archive.org, which has its covers. */
const SITE: SpacedSite = {
  service: 'librivox',
  allowRedirect: isArchiveUrl,
  /** Neither the query of a search nor the path of a cover, which both name the book. */
  log: { label: 'librivox', path: (at) => (isArchiveUrl(at) ? '/:cover' : at.pathname) },
}

/**
 * LibriVox's answers by URL, for an hour. Two processes: safe: each process may fetch its own copy, and none is kept
 * longer than in one process. Nothing in Folio changes what LibriVox answers.
 */
const cache = answerCache(60 * 60_000, 200)

export function resetLibrivox(): void {
  cache.clear()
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
  const answer = await fetchCachedJson(SITE, cache, url, { ...options, notFoundValue: null })
  return answer.ok ? { ok: true, value: parseAudiobooks(answer.value) } : answer
}

/** The cover at `address`, which must be on archive.org, as must every address it redirects to. */
export async function librivoxCover(address: string, options: SiteOptions = {}): Promise<Fetched<Uint8Array>> {
  const url = URL.parse(address)
  if (!url || !isArchiveUrl(url)) return { ok: false, problem: 'unavailable' }
  return fetchSpaced(SITE, url, { accept: 'image/*', maxBytes: OUTBOUND_MAX_IMAGE_BYTES }, options)
}
