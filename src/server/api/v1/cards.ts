import '@tanstack/react-start/server-only'
import type { ApiCard, ApiPage } from '../../../shared/api/v1.ts'
import { type OpenedPages, openedPages } from '../../books/opened.ts'
import { refFor, slugOf } from '../../books/ref.ts'
import type { Db } from '../../db.ts'
import { type CardRow, cardsPage } from '../../flashcards/store.ts'
import { toCardView } from '../../flashcards/view.ts'
import { encodeCursor } from '../cursor.ts'
import { absolute, apiRead, fail } from './gate.ts'
import { type CardsQuery, parseCardsQuery } from './query.ts'

/** A card as the API answers it, with its book among `books`, the ones `openedPages` opened. */
export function toApiCard(row: CardRow, books: ReadonlyMap<string, OpenedPages>): ApiCard {
  const slug = slugOf(row.book)
  const book = books.get(slug)
  const view = toCardView(row, book?.pages ?? null)
  return {
    id: row.id,
    book: slug,
    bookTitle: book?.title ?? '',
    front: row.front,
    back: row.back,
    box: row.box,
    dueAt: view.dueAt,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: view.createdAt,
    url: view.source ? absolute(view.source.pageHref) : null,
  }
}

/**
 * A page of the reader's cards, oldest first, with the cursor for the next. Each links to the page it came from, as
 * the Flashcards page does; one on a book the reader can no longer open has no link.
 */
export async function cardsData(db: Db, userId: number, query: CardsQuery): Promise<ApiPage<ApiCard>> {
  const rows = await cardsPage(db, userId, {
    book: query.book === null ? null : refFor(query.book),
    due: query.due,
    cursor: query.cursor,
    limit: query.limit,
  })
  const page = rows.slice(0, query.limit)
  const books = await openedPages(
    db,
    userId,
    page.map((row) => row.book),
  )
  const last = page.at(-1)
  return {
    items: page.map((row) => toApiCard(row, books)),
    next: rows.length > query.limit && last ? encodeCursor({ at: last.at, id: last.id }) : null,
  }
}

export const handleCards = (request: Request) =>
  apiRead(request, 'api cards', async ({ session, db, url }) => {
    const query = parseCardsQuery(url.searchParams)
    return query ? cardsData(db, session.userId, query) : fail(400, 'invalid')
  })
