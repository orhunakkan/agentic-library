import { useEffect, useState } from 'react'
import { searchInBook } from '~/server/functions'
import type { BookSearchHit } from '~/shared/content/book-search'

/**
 * The text matches for `query` in book `book`, or null under two characters. It waits 220 ms for a pause in typing,
 * drops an answer that comes back after the query has changed, and treats a failed search as no matches.
 */
export function useInBookSearch(book: string, query: string): BookSearchHit[] | null {
  const [hits, setHits] = useState<BookSearchHit[] | null>(null)

  useEffect(() => {
    if (query.length < 2) {
      setHits(null)
      return
    }
    let live = true
    const timer = setTimeout(() => {
      searchInBook({ data: { book, q: query } })
        .then((r) => live && setHits(r))
        .catch(() => live && setHits([]))
    }, 220)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, book])

  return hits
}
