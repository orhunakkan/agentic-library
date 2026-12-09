import '@tanstack/react-start/server-only'
import { isMailArticle } from '~/shared/articles/contract'
import type { CitationSource } from '~/shared/highlights/citation'
import type { ExportBook } from '~/shared/highlights/markdown'
import { refFor } from '../books/ref.ts'
import type { Db } from '../db.ts'

interface DetailsRow {
  id: string
  publisher: string | null
  published_year: number | null
  article_url: string | null
}

/**
 * What a citation names for each of the reader's books, by slug: its title and author as the export has them, and a
 * private book's publisher, year and article address from one query. Catalogue and removed books have neither.
 */
export async function exportSources(
  db: Db,
  userId: number,
  books: readonly ExportBook[],
): Promise<Map<string, CitationSource>> {
  const ids = books.flatMap((book) => {
    const id = refFor(book.slug).userBookId
    return id === null ? [] : [id]
  })
  const rows = ids.length
    ? await db<DetailsRow[]>`
        select id, publisher, published_year, article_url from user_books
        where id = any(${ids}::uuid[]) and user_id = ${userId}`
    : []
  const details = new Map(rows.map((row) => [row.id, row]))
  return new Map(
    books.map((book) => {
      const id = refFor(book.slug).userBookId
      const row = id === null ? undefined : details.get(id)
      const source: CitationSource = {
        kind: row?.article_url ? 'article' : 'book',
        title: book.title,
        author: book.author,
        publisher: row?.publisher ?? null,
        year: row?.published_year ?? null,
        /** An emailed newsletter's mid: address is no page a reader of the citation could visit. */
        url: row?.article_url && !isMailArticle(row.article_url) ? row.article_url : null,
      }
      return [book.slug, source]
    }),
  )
}
