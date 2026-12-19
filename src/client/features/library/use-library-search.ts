import { useEffect, useState } from 'react'
import { searchMyLibrary } from '~/server/account-functions'
import type { LibraryHit } from '~/shared/library-search/query'

/** Whether `query` is searched for in the text of the reader's books: when `enabled`, from two characters. */
export const searchesText = (query: string, enabled: boolean) => enabled && query.trim().length >= 2

/**
 * The pages of the reader's own books and articles whose text holds every word of `query`, or null under two
 * characters, when not `enabled`, or while the answer for this query hasn't come yet, so a hit shown always belongs to
 * the query typed. It waits 220 ms for a pause in typing, drops an answer that comes back after the query has changed,
 * and treats a failed search as no hits.
 */
export function useLibrarySearch(query: string, enabled: boolean): LibraryHit[] | null {
  /** The last answer, with the query it answers. */
  const [answer, setAnswer] = useState<{ query: string; hits: LibraryHit[] } | null>(null)
  const trimmed = query.trim()
  const searching = searchesText(trimmed, enabled)

  useEffect(() => {
    if (!searching) return
    let live = true
    const timer = setTimeout(() => {
      searchMyLibrary({ data: { q: trimmed } })
        .catch(() => [])
        .then((hits) => live && setAnswer({ query: trimmed, hits }))
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [trimmed, searching])

  return searching && answer?.query === trimmed ? answer.hits : null
}
