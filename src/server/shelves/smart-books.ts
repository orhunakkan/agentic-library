import '@tanstack/react-start/server-only'
import { matchesRules, type RuleBook, type SmartRules } from '../../shared/shelves/smart-rules.ts'
import type { Db } from '../db.ts'
import { ratingsByBook } from '../ratings/store.ts'
import { libraryStatuses } from '../reading-status/read.ts'

/** A book a smart shelf may pick: what the rules look at, and whether it is an article. */
export type SmartShelfBook = RuleBook & { isArticle: boolean }

/**
 * Which of `books` a smart shelf's rules pick now, in their order, by the reader's statuses and ratings as they stand.
 * Each caller brings the books it lists: the public API everything in the library, OPDS the reader's own text.
 */
export async function smartShelfPicker<B extends SmartShelfBook>(
  db: Db,
  userId: number,
  books: readonly B[],
): Promise<(rules: SmartRules) => B[]> {
  const [statuses, stars] = await Promise.all([libraryStatuses(db, userId), ratingsByBook(db, userId)])
  const articles = new Set(books.filter((book) => book.isArticle).map((book) => book.slug))
  const marks = {
    status: (slug: string) => statuses[slug] ?? null,
    stars: (slug: string) => stars[slug] ?? null,
    isArticle: (slug: string) => articles.has(slug),
  }
  return (rules) => books.filter((book) => matchesRules(book, rules, marks))
}
