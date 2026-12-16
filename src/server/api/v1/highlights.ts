import '@tanstack/react-start/server-only'
import type { ApiHighlight, ApiPage } from '../../../shared/api/v1.ts'
import { highlightFields } from '../../../shared/highlights/json.ts'
import type { OpenedPages } from '../../books/opened.ts'
import { refFor } from '../../books/ref.ts'
import { getConfig } from '../../config.ts'
import type { Db } from '../../db.ts'
import { type FeedHighlight, feedHighlight, highlightsFeed } from '../../highlights/feed.ts'
import { encodeCursor } from '../cursor.ts'
import { apiRead, fail } from './gate.ts'
import { type HighlightsQuery, parseHighlightsQuery } from './query.ts'

function toApiHighlight({ book, bookTitle, view }: FeedHighlight): ApiHighlight {
  const { id, ...fields } = highlightFields(view, getConfig().appOrigin)
  return { id, book, bookTitle, ...fields }
}

/**
 * One of the reader's highlights as the list answers it, or null when they have no such one: for webhooks. `books` holds
 * the books opened already, so a run of highlights in one book reads it once.
 */
export async function highlightData(
  db: Db,
  userId: number,
  id: string,
  books?: Map<string, OpenedPages>,
): Promise<ApiHighlight | null> {
  const highlight = await feedHighlight(db, userId, id, books)
  return highlight && toApiHighlight(highlight)
}

/** A page of the reader's highlights, oldest change first, with the cursor for the next. */
export async function highlightsData(db: Db, userId: number, query: HighlightsQuery): Promise<ApiPage<ApiHighlight>> {
  const feed = await highlightsFeed(db, userId, {
    book: query.book === null ? null : refFor(query.book),
    after: query.updatedAfter,
    cursor: query.cursor,
    limit: query.limit,
  })
  return {
    items: feed.items.map(toApiHighlight),
    next: feed.next && encodeCursor(feed.next),
  }
}

export const handleHighlights = (request: Request) =>
  apiRead(request, 'api highlights', async ({ session, db, url }) => {
    const query = parseHighlightsQuery(url.searchParams)
    return query ? highlightsData(db, session.userId, query) : fail(400, 'invalid')
  })
