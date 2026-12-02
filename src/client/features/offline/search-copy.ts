import { type BookSearchHit, IN_BOOK_HIT_LIMIT, searchBook } from '~/shared/content/book-search'
import type { BookContent } from '~/shared/content/schema'
import { offlineBookUrl } from '~/shared/offline/book'
import { SUMMARY_HEADER } from '~/shared/offline/summary'
import { BOOKS_CACHE, existingCache, mayOpen, type OfflineEnv, offlineEnv, readCopy } from './store'

/** The text of the copy searched last, and the summary it was saved with, which changes when it's saved again. */
interface ParsedCopy {
  slug: string
  saved: string
  content: BookContent
}

/** One parsed copy per browser's Cache Storage, so a reader typing doesn't parse a large file on every key. */
const lastParsed = new WeakMap<CacheStorage, ParsedCopy>()

/** The summary a downloaded copy was saved with, read from its headers without its body, or null with no copy. */
async function savedSummary(slug: string, env: OfflineEnv): Promise<string | null> {
  const response = await (await existingCache(env, BOOKS_CACHE))?.match(offlineBookUrl(slug))
  return response ? (response.headers.get(SUMMARY_HEADER) ?? '') : null
}

/**
 * The text matches for `query` in this device's downloaded copy of book `slug`, as the server's search finds them, or
 * null when there's no copy or it may no longer be opened, so the caller asks the server. The reader's own path
 * removes a copy that may not be opened; this leaves it.
 */
export async function searchCopy(
  slug: string,
  query: string,
  env: OfflineEnv = offlineEnv(),
): Promise<BookSearchHit[] | null> {
  if (!env.caches || !mayOpen(slug, env)) return null
  const saved = await savedSummary(slug, env)
  if (saved === null) return null
  let parsed = lastParsed.get(env.caches)
  if (parsed?.slug !== slug || parsed.saved !== saved) {
    const copy = await readCopy(slug, env)
    if (!copy) return null
    parsed = { slug, saved, content: copy.content }
    lastParsed.set(env.caches, parsed)
  }
  return searchBook(parsed.content, query, { limit: IN_BOOK_HIT_LIMIT })
}
