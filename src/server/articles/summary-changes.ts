import '@tanstack/react-start/server-only'
import type { ArticleSummarySetting, SuggestedShelf } from '../../shared/articles/contract.ts'
import { privateBookSlug, refFor } from '../../shared/content/book-slug.ts'
import { isSmartShelf } from '../../shared/shelves/contract.ts'
import { shelfNameKey } from '../../shared/shelves/shelves.ts'
import { modelOf, readerAiTarget } from '../ai-call.ts'
import { type BookRef, slugOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { createShelf, listShelves, type ShelfRow, setShelfBook } from '../shelves/store.ts'
import type { UserArticle } from '../user-books.ts'
import { scheduleSummary } from './summary.ts'

/**
 * Turns summarising new articles on or off, and answers whether that changed it, and whether it turned off the filing
 * that was on with it, which never comes back by itself. Turning it off also stops the summaries waiting to be written,
 * so nothing more is sent; one being written already is left to finish.
 */
export function setSummariseArticles(
  db: Pool,
  userId: number,
  on: boolean,
): Promise<{ changed: boolean; filingOff: boolean }> {
  return db.begin(async (tx): Promise<{ changed: boolean; filingOff: boolean }> => {
    const [row] = await tx<{ previous: boolean; filing: boolean }[]>`
      update users u set summarise_articles = ${on}, file_articles = u.file_articles and ${on} and old.previous
      from (select summarise_articles as previous, file_articles as filing from users where id = ${userId} for update) old
      where u.id = ${userId}
      returning old.previous, old.filing`
    if (!on)
      await tx`
        update user_books set summary_state = null, summary_leased_until = null
        where user_id = ${userId} and summary_state = 'pending'
          and (summary_leased_until is null or summary_leased_until < now())`
    const wasOn = row?.previous ?? on
    return { changed: wasOn !== on, filingOff: !on && wasOn && row?.filing === true }
  })
}

/** The setting as the Articles page shows it, with the model that would answer. */
export async function summarySetting(db: Db, userId: number): Promise<ArticleSummarySetting> {
  const [rows, target] = await Promise.all([
    db<{ summarise_articles: boolean; file_articles: boolean }[]>`
      select summarise_articles, file_articles from users where id = ${userId}`,
    readerAiTarget(db, userId),
  ])
  const on = rows[0]?.summarise_articles === true
  return {
    on,
    answers: target && { provider: target.provider, model: modelOf(target) },
    filing: on && rows[0]?.file_articles === true,
  }
}

/**
 * The shelves suggested for an article as its card offers them, against the shelves the reader has now: one it is on
 * already, or that is smart, is left out, and one the reader doesn't have is new.
 */
export function offeredShelves(
  article: Pick<UserArticle, 'id' | 'suggestedShelves'>,
  shelves: readonly ShelfRow[],
): SuggestedShelf[] {
  return article.suggestedShelves.flatMap((name): SuggestedShelf[] => {
    const key = shelfNameKey(name)
    const shelf = shelves.find((one) => shelfNameKey(one.name) === key)
    if (!shelf) return [{ name, isNew: true }]
    if (isSmartShelf(shelf) || shelf.books.map(slugOf).includes(privateBookSlug(article.id))) return []
    return [{ name, isNew: false }]
  })
}

/**
 * Starts again the reader's summaries that are waiting with no run holding them, as a restart leaves them. With the
 * setting off, one whose run died is left as failed instead, so nothing is sent the reader may no longer want sent; one
 * never begun was asked for by hand, as turning the setting off stops the others.
 */
export async function resumeSummaries(db: Db, userId: number): Promise<void> {
  await db`
    update user_books set summary_state = 'failed', summary_leased_until = null
    where user_id = ${userId} and summary_state = 'pending' and summary_leased_until < now()
      and not (select summarise_articles from users where id = ${userId})`
  const rows = await db<{ id: string }[]>`
    select id from user_books
    where user_id = ${userId} and summary_state = 'pending'
      and (summary_leased_until is null or summary_leased_until < now())`
  for (const row of rows) scheduleSummary(userId, row.id)
}

type Filed = 'shelved' | 'smart-shelf' | 'limit-shelves' | 'limit-books'

/**
 * Puts a book on the reader's manual shelf of this name, or makes one with it. `changed` when the shelf was made or
 * deleted between looking it up and using it, as a button pressed twice does.
 */
async function fileOnShelf(db: Pool, userId: number, book: BookRef, name: string): Promise<Filed | 'changed'> {
  const key = shelfNameKey(name)
  const shelf = (await listShelves(db, userId)).find((one) => shelfNameKey(one.name) === key)
  if (shelf && isSmartShelf(shelf)) return 'smart-shelf'
  const filed = shelf
    ? await setShelfBook(db, userId, shelf.id, book, true)
    : await createShelf(db, userId, { name, key }, book)
  if (typeof filed !== 'string') return 'shelved'
  return filed === 'limit-shelves' || filed === 'limit-books' ? filed : 'changed'
}

/**
 * Puts an article on one of the shelves suggested for it, and takes the suggestion off its list. The shelf is looked up
 * by name now, as the reader may have made, renamed or deleted one since: a manual shelf gets the article, and with
 * none of that name one is made. A smart shelf fills itself, so its suggestion is only dropped.
 */
export async function shelveArticle(
  db: Pool,
  userId: number,
  bookId: string,
  name: unknown,
): Promise<Filed | 'missing' | 'not-suggested'> {
  const [article] = await db<{ suggested_shelves: string[] }[]>`
    select suggested_shelves from user_books
    where id = ${bookId} and user_id = ${userId} and article_url is not null`
  if (!article) return 'missing'
  if (typeof name !== 'string' || !article.suggested_shelves.includes(name)) return 'not-suggested'
  const book = refFor(privateBookSlug(bookId))
  let filed = await fileOnShelf(db, userId, book, name)
  if (filed === 'changed') filed = await fileOnShelf(db, userId, book, name)
  if (filed === 'changed') throw new Error('The shelf kept changing while an article was put on it')
  if (filed === 'shelved' || filed === 'smart-shelf')
    await db`
      update user_books set suggested_shelves = array_remove(suggested_shelves, ${name})
      where id = ${bookId} and user_id = ${userId}`
  return filed
}

/** Drops every shelf suggested for an article; false when it isn't the reader's. */
export async function dismissShelves(db: Db, userId: number, bookId: string): Promise<boolean> {
  const result = await db`
    update user_books set suggested_shelves = '{}'
    where id = ${bookId} and user_id = ${userId} and article_url is not null`
  return result.count > 0
}
