import '@tanstack/react-start/server-only'
import type { FiledShelf } from '../../shared/articles/contract.ts'
import { privateBookSlug, refFor } from '../../shared/content/book-slug.ts'
import { byShelfName } from '../../shared/shelves/shelves.ts'
import type { Db, Pool } from '../db.ts'
import { shelveByModel } from '../shelves/store.ts'

/**
 * Puts an article on those of its suggested shelves that the reader already has, takes these off its suggestions, and
 * answers how many they were: none unless the reader has both summaries and filing on. The settings and the suggestions
 * are read as they are now, with the reader's row held, so one turned off or dismissed a moment before files nothing.
 */
export function fileSuggested(db: Pool, userId: number, bookId: string): Promise<number> {
  return db.begin(async (tx): Promise<number> => {
    const [reader] = await tx<{ filing: boolean }[]>`
      select summarise_articles and file_articles as filing from users where id = ${userId} for update`
    if (!reader?.filing) return 0
    const [article] = await tx<{ suggested_shelves: string[] }[]>`
      select suggested_shelves from user_books
      where id = ${bookId} and user_id = ${userId} and article_url is not null
      for update`
    if (!article) return 0
    const filed = await shelveByModel(tx, userId, refFor(privateBookSlug(bookId)), article.suggested_shelves)
    const left = article.suggested_shelves.filter((name) => !filed.includes(name))
    if (filed.length > 0) await tx`update user_books set suggested_shelves = ${left}::text[] where id = ${bookId}`
    return filed.length
  })
}

/**
 * Takes an article off a shelf its reader's model put it on, and doesn't suggest the shelf again; false when the model
 * didn't put it there.
 */
export async function unshelveArticle(db: Db, userId: number, bookId: string, shelfId: string): Promise<boolean> {
  const result = await db`
    delete from shelf_books
    where shelf_id = ${shelfId} and user_id = ${userId} and user_book_id = ${bookId} and filed_by_model`
  return result.count > 0
}

/** Turns filing new articles on or off, and says whether that changed it. Only with summaries on can it be turned on. */
export function setFileArticles(
  db: Pool,
  userId: number,
  on: boolean,
): Promise<{ changed: boolean } | 'summaries-off'> {
  return db.begin(async (tx): Promise<{ changed: boolean } | 'summaries-off'> => {
    const [reader] = await tx<{ summarise_articles: boolean; file_articles: boolean }[]>`
      select summarise_articles, file_articles from users where id = ${userId} for update`
    if (on && !reader?.summarise_articles) return 'summaries-off'
    if (reader?.file_articles === on) return { changed: false }
    await tx`update users set file_articles = ${on} where id = ${userId}`
    return { changed: true }
  })
}

/** The shelves the reader's model put each article on, by the article's id. */
export async function filedShelves(db: Db, userId: number): Promise<Map<string, FiledShelf[]>> {
  const rows = await db<(FiledShelf & { book: string })[]>`
    select sb.user_book_id as book, s.id, s.name
    from shelf_books sb join shelves s on s.id = sb.shelf_id
    where sb.user_id = ${userId} and sb.user_book_id is not null and sb.filed_by_model`
  const byArticle = new Map<string, FiledShelf[]>()
  for (const { book, id, name } of rows.sort(byShelfName))
    byArticle.set(book, [...(byArticle.get(book) ?? []), { id, name }])
  return byArticle
}
