import '@tanstack/react-start/server-only'
import { htmlTextBlocks } from '../../shared/content/html-text.ts'
import { searchText } from '../../shared/lib/search.ts'
import type { Db, Pool } from '../db.ts'
import { logError } from '../redact.ts'

/**
 * The most characters of a page's text that are indexed. Postgres refuses a search index over 1 MB, which a page of one
 * huge block can pass; such a page is searched by its start, and its whole text is still kept.
 */
export const MAX_INDEXED_CHARS = 100_000

/** A screen page's text, as the search index and Ask keep it: its text blocks, joined by a blank line. */
export function pageText(html: string): string {
  return htmlTextBlocks(html).join('\n\n')
}

/**
 * Replaces the search index rows of one chapter with a row per page. A page with no text still gets a row, so
 * `indexMissing` doesn't pick its chapter again.
 */
export async function indexChapter(tx: Db, bookId: string, position: number, pages: readonly string[]): Promise<void> {
  await tx`delete from user_book_pages where book_id = ${bookId} and position = ${position}`
  if (pages.length === 0) return
  const rows = pages.map((html, i) => {
    const body = pageText(html)
    return { page: i + 1, body, folded: searchText(body).slice(0, MAX_INDEXED_CHARS) }
  })
  await tx`
    insert into user_book_pages (book_id, position, page, body, search)
    select ${bookId}, ${position}, r.page, r.body, to_tsvector('simple', r.folded)
    from unnest(${rows.map((r) => r.page)}::int[], ${rows.map((r) => r.body)}::text[],
      ${rows.map((r) => r.folded)}::text[]) as r(page, body, folded)`
}

/**
 * Indexes up to `limit` chapters of ready text books and articles that have pages but no search index rows, such as
 * those imported before full-text search, and answers how many it indexed. Each chapter's pages are read in its own
 * transaction, under a lock, so a book deleted meanwhile is skipped and only one chapter's pages are held at a time. A
 * chapter that can't be indexed doesn't keep the rest from it: the run goes on, then fails saying how many couldn't.
 *
 * Whether a chapter has pages is read from its word counts, which `storeChapter` writes beside them, so a run that finds
 * nothing to do never reads the books' text; only a chapter stored without counts falls back to its pages.
 */
export async function indexMissing(db: Pool, limit = 200): Promise<number> {
  const chapters = await db<{ book_id: string; position: number }[]>`
    select c.book_id, c.position
    from user_book_chapters c
    join user_books b on b.id = c.book_id
    where b.status = 'ready' and b.format is null
      and coalesce(cardinality(c.page_words), jsonb_array_length(c.pages)) > 0
      and not exists (select 1 from user_book_pages p where p.book_id = c.book_id and p.position = c.position)
    order by b.ready_at, c.book_id, c.position
    limit ${limit}`
  let indexed = 0
  let failed = 0
  let cause: unknown
  for (const chapter of chapters) {
    try {
      await db.begin(async (tx) => {
        const [stored] = await tx<{ pages: string[] }[]>`
          select pages from user_book_chapters
          where book_id = ${chapter.book_id} and position = ${chapter.position}
          for share`
        if (!stored) return
        await indexChapter(tx, chapter.book_id, chapter.position, stored.pages)
        indexed++
      })
    } catch (error) {
      logError('index a chapter', error)
      failed++
      cause ??= error
    }
  }
  if (failed > 0) throw new Error(`could not index ${failed} of ${chapters.length} chapters`, { cause })
  return indexed
}
