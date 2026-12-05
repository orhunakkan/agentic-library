import '@tanstack/react-start/server-only'
import type { ApiHighlight, ApiPage } from '../../../shared/api/v1.ts'
import { refFor } from '../../books/ref.ts'
import type { Db } from '../../db.ts'
import { highlightsFeed } from '../../highlights/feed.ts'
import { encodeCursor } from '../cursor.ts'
import { absolute, apiRead, fail } from './gate.ts'
import { type HighlightsQuery, parseHighlightsQuery } from './query.ts'

/** A page of the reader's highlights, oldest change first, with the cursor for the next. */
export async function highlightsData(db: Db, userId: number, query: HighlightsQuery): Promise<ApiPage<ApiHighlight>> {
  const feed = await highlightsFeed(db, userId, {
    book: query.book === null ? null : refFor(query.book),
    after: query.updatedAfter,
    cursor: query.cursor,
    limit: query.limit,
  })
  return {
    items: feed.items.map(({ book, bookTitle, view }) => ({
      id: view.id,
      book,
      bookTitle,
      text: view.text,
      note: view.note,
      tags: view.tags,
      color: view.color,
      chapterTitle: view.place?.chapterTitle ?? null,
      label: view.place?.label ?? null,
      url: view.place ? absolute(view.place.href) : null,
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
    })),
    next: feed.next && encodeCursor(feed.next),
  }
}

export const handleHighlights = (request: Request) =>
  apiRead(request, 'api highlights', async ({ session, db, url }) => {
    const query = parseHighlightsQuery(url.searchParams)
    return query ? highlightsData(db, session.userId, query) : fail(400, 'invalid')
  })
