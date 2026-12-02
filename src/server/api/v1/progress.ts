import '@tanstack/react-start/server-only'
import { READ_LIMITS } from '~/shared/sync/sync'
import type { ApiPage, ApiProgress } from '../../../shared/api/v1.ts'
import { slugOf } from '../../books/ref.ts'
import type { Db } from '../../db.ts'
import { newPlaceCache, preloadBooks } from '../../sync/places.ts'
import { toPlace } from '../../sync/read.ts'
import { listReading } from '../../sync/store.ts'
import { absolute, apiRead, fail } from './gate.ts'

/**
 * Where the reader is in each book, newest first, up to the sync's limit; a place in a book they can no longer open
 * is left out. Listening places aren't here yet.
 */
export async function progressData(db: Db, userId: number): Promise<ApiPage<ApiProgress>> {
  const rows = await listReading(db, userId, READ_LIMITS.reading)
  const cache = newPlaceCache()
  await preloadBooks(
    db,
    userId,
    rows.map((row) => slugOf(row.ref)),
    cache,
  )
  const items: ApiProgress[] = []
  for (const row of rows) {
    const place = await toPlace(db, userId, row, cache)
    if (!place) continue
    items.push({
      book: place.book,
      bookTitle: place.bookTitle,
      label: place.label,
      chapterTitle: place.chapterTitle,
      url: absolute(place.href),
      at: new Date(place.at).toISOString(),
      device: place.device,
    })
  }
  return { items, next: null }
}

export const handleProgress = (request: Request) =>
  apiRead(request, 'api progress', async ({ session, db, url }) =>
    url.search === '' ? progressData(db, session.userId) : fail(400, 'invalid'),
  )
