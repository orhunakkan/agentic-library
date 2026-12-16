import '@tanstack/react-start/server-only'
import { passageSnippet } from '../../shared/content/book-search.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { chapterPageHref } from '../../shared/content/navigation.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { type LibraryHit, libraryTsQuery } from '../../shared/library-search/query.ts'
import { isUuid } from '../../shared/uuid.ts'
import type { Db, Pool } from '../db.ts'

/** A page of the reader's own books or articles that a library search found, with its whole text and its place. */
export interface LibraryPassage {
  bookId: string
  kind: 'book' | 'article'
  bookTitle: string
  author: string
  chapterTitle: string
  chapterSlug: string
  page: number
  href: string
  /** The whole page's text. */
  body: string
  rank: number
}

export interface LibrarySearchOptions {
  /** The most pages answered, 20 unless given, and never more than 50. */
  limit?: number
  /** The most pages answered from one book, 3 unless given. */
  perBook?: number
  /** Whether a page must hold every word of the query (the default) or any one of them. */
  match?: 'all' | 'any'
  /** Only these books, by id; every book when not given. */
  books?: readonly string[]
}

export const MAX_LIBRARY_PASSAGES = 50

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Math.floor(value)))

/**
 * The pages of the reader's ready text books and articles that best match `query`, each word a prefix, accents folded:
 * the best `perBook` a book, ordered by rank, then the most recently imported book, then reading order.
 */
export async function searchLibrary(
  db: Db,
  userId: number,
  query: string,
  options: LibrarySearchOptions = {},
): Promise<LibraryPassage[]> {
  const tsQuery = libraryTsQuery(query, { match: options.match ?? 'all' })
  if (tsQuery === null) return []
  const books = options.books?.filter(isUuid) ?? null
  if (books?.length === 0) return []
  const limit = clamp(options.limit ?? 20, 1, MAX_LIBRARY_PASSAGES)
  const perBook = clamp(options.perBook ?? 3, 1, MAX_LIBRARY_PASSAGES)
  const rows = await db<
    {
      book_id: string
      article_url: string | null
      title: string
      author: string
      chapter_title: string
      slug: string
      position: number
      page: number
      body: string
      rank: number
    }[]
  >`
    with ranked as (
      select p.book_id, p.position, p.page, ts_rank_cd(p.search, q.query) as rank,
        row_number() over (
          partition by p.book_id order by ts_rank_cd(p.search, q.query) desc, p.position, p.page) as n
      from to_tsquery('simple', ${tsQuery}) as q(query)
        join user_book_pages p on p.search @@ q.query
        join user_books b on b.id = p.book_id
      where b.user_id = ${userId} and b.status = 'ready' and b.format is null
        and (${books}::uuid[] is null or b.id = any(${books}::uuid[]))
    )
    select r.book_id, b.article_url, b.title, b.author, c.title as chapter_title, c.slug, r.position, r.page, p.body,
      r.rank
    from ranked r
      join user_books b on b.id = r.book_id
      join user_book_chapters c on c.book_id = r.book_id and c.position = r.position
      join user_book_pages p on p.book_id = r.book_id and p.position = r.position and p.page = r.page
    where r.n <= ${perBook}
    order by r.rank desc, b.ready_at desc, r.book_id, r.position, r.page
    limit ${limit}`
  return rows.map((row) => ({
    bookId: row.book_id,
    kind: row.article_url === null ? 'book' : 'article',
    bookTitle: row.title,
    author: row.author,
    chapterTitle: row.chapter_title,
    chapterSlug: row.slug,
    page: row.page,
    href: chapterPageHref(privateBookSlug(row.book_id), row.slug, row.page),
    body: row.body,
    rank: row.rank,
  }))
}

/**
 * How long a text search may take: for the palette, a later answer is for a query the reader has typed past; for an
 * agent's search, the other kinds it looks in wait for this one.
 */
export const LIBRARY_HITS_TIMEOUT_MS = 2000

/** Postgres's code for a statement cancelled by its timeout. */
const QUERY_CANCELED = '57014'

/** `searchLibrary`, given up after `timeoutMs`: null when time ran out. */
export async function timedPassages(
  db: Pool,
  userId: number,
  query: string,
  options: LibrarySearchOptions = {},
  timeoutMs = LIBRARY_HITS_TIMEOUT_MS,
): Promise<LibraryPassage[] | null> {
  try {
    return await db.begin(async (tx) => {
      await tx`select set_config('statement_timeout', ${String(timeoutMs)}, true)`
      return searchLibrary(tx, userId, query, options)
    })
  } catch (error) {
    if (isObject(error) && error.code === QUERY_CANCELED) return null
    throw error
  }
}

/**
 * The ⌘K palette's text hits for `query`: each page's place and a marked snippet; its text stays on the server. A search
 * that takes longer than `timeoutMs` answers nothing.
 */
export async function libraryHits(
  db: Pool,
  userId: number,
  query: string,
  timeoutMs = LIBRARY_HITS_TIMEOUT_MS,
): Promise<LibraryHit[]> {
  const passages = (await timedPassages(db, userId, query, {}, timeoutMs)) ?? []
  return passages.map((passage) => ({
    href: passage.href,
    kind: passage.kind,
    bookTitle: passage.bookTitle,
    chapterTitle: passage.chapterTitle,
    page: passage.page,
    snippet: passageSnippet(passage.body, query),
  }))
}
