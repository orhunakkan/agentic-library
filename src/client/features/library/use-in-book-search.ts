import { useEffect, useState } from 'react'
import { searchCopy } from '~/client/features/offline/search-copy'
import { searchInBook } from '~/server/functions'
import type { BookSearchHit } from '~/shared/content/book-search'

/**
 * The text matches for `query` in book `book`, or null under two characters. It waits 220 ms for a pause in typing,
 * drops an answer that comes back after the query has changed, and treats a failed search as no matches. A copy
 * downloaded to this device is searched here, online too, and the server is asked only for a book with none.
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
      searchCopy(book, query)
        .catch(() => null)
        .then((found) => found ?? searchInBook({ data: { book, q: query } }))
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
