import '@tanstack/react-start/server-only'
import { slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { bookSummaries } from './store.ts'

/** How many highlights the reader has in each book, by book slug: for the public API's book list. */
export async function highlightCounts(db: Db, userId: number): Promise<Map<string, number>> {
  const summaries = await bookSummaries(db, userId)
  return new Map(summaries.map((summary) => [slugOf(summary.book), summary.highlights]))
}
