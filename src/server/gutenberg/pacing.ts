import '@tanstack/react-start/server-only'

/** The Project Gutenberg downloads one process holds at once: each is up to 50 MB in memory. */
export const DOWNLOADS_IN_FLIGHT = 2
export type GutenbergKind = 'search' | 'file'

/**
 * Downloads in flight in this process. Two processes: kept per process on purpose, as it bounds this process's memory;
 * two processes each hold two. Each reader's searches and downloads an hour are counted in Postgres (`pace.ts`).
 */
let downloading = 0

export function resetGutenbergPacing(): void {
  downloading = 0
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
