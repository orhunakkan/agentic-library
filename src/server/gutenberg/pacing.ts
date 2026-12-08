import '@tanstack/react-start/server-only'
import { GUTENBERG_FILE_LIMIT, GUTENBERG_SEARCH_LIMIT, type Limit, nextAllowedAt } from '../rate-limit.ts'

/**
 * Each reader's searches and downloads of Project Gutenberg's books, in memory as the article fetches are: nothing
 * about them is stored. Downloads in flight are capped across the server, so at most two 50 MB files are held at once.
 */

const READERS_MAX = 10_000
export const DOWNLOADS_IN_FLIGHT = 2
export type GutenbergKind = 'search' | 'file'

const LIMITS: Record<GutenbergKind, Limit> = { search: GUTENBERG_SEARCH_LIMIT, file: GUTENBERG_FILE_LIMIT }
const counts: Record<GutenbergKind, Map<number, number[]>> = { search: new Map(), file: new Map() }
let downloading = 0

export function resetGutenbergPacing(): void {
  counts.search.clear()
  counts.file.clear()
  downloading = 0
}

/** Counts one search or download for the reader; when they're at the limit, when they may try again. */
export function takeGutenberg(kind: GutenbergKind, userId: number, now = Date.now()): Date | null {
  const limit = LIMITS[kind]
  const readers = counts[kind]
  const recent = (readers.get(userId) ?? []).filter((t) => t > now - limit.windowMs)
  const retryAt = nextAllowedAt(
    recent.map((t) => new Date(t)),
    limit,
    new Date(now),
  )
  if (!retryAt) recent.push(now)
  readers.delete(userId)
  readers.set(userId, recent)
  while (readers.size > READERS_MAX) readers.delete(readers.keys().next().value as number)
  return retryAt
}

/** Takes a place for one download, and gives back the call that frees it; null when both places are taken. */
export function enterDownload(): (() => void) | null {
  if (downloading >= DOWNLOADS_IN_FLIGHT) return null
  downloading++
  let released = false
  return () => {
    if (released) return
    released = true
    /** Never below 0, should a place be freed after resetGutenbergPacing. */
    downloading = Math.max(0, downloading - 1)
  }
}
