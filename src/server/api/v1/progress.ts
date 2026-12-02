import '@tanstack/react-start/server-only'
import { READ_LIMITS, type ReadingPlace } from '~/shared/sync/sync'
import type { ApiPage, ApiPlace, ApiProgress } from '../../../shared/api/v1.ts'
import { slugOf } from '../../books/ref.ts'
import type { Db } from '../../db.ts'
import { newPlaceCache, preloadBooks } from '../../sync/places.ts'
import { toPlace } from '../../sync/read.ts'
import { listReading, type ReadingRow } from '../../sync/store.ts'
import { absolute, apiRead, fail } from './gate.ts'

/**
 * Where the reader is in each book, newest first, up to the sync's limit; a place in a book they can no longer open
 * is left out. Listening places aren't here yet.
 */
export async function progressData(db: Db, userId: number): Promise<ApiPage<ApiProgress>> {
  const rows = await listReading(db, userId, READ_LIMITS.reading)
  const places = await readingPlaces(db, userId, rows)
  return {
    items: places.map((place) => ({ book: place.book, bookTitle: place.bookTitle, ...toApiPlace(place) })),
    next: null,
  }
}

export function toApiPlace(place: ReadingPlace): ApiPlace {
  return {
    label: place.label,
    chapterTitle: place.chapterTitle,
    url: absolute(place.href),
    at: new Date(place.at).toISOString(),
    device: place.device,
  }
}

/** The places these rows name, in order, each resolved in its book; one the reader can no longer open is left out. */
export async function readingPlaces(db: Db, userId: number, rows: readonly ReadingRow[]): Promise<ReadingPlace[]> {
  const cache = newPlaceCache()
  await preloadBooks(
    db,
    userId,
    rows.map((row) => slugOf(row.ref)),
    cache,
  )
  const places: ReadingPlace[] = []
  for (const row of rows) {
    const place = await toPlace(db, userId, row, cache)
    if (place) places.push(place)
  }
  return places
}

export const handleProgress = (request: Request) =>
  apiRead(request, 'api progress', async ({ session, db, url }) =>
    url.search === '' ? progressData(db, session.userId) : fail(400, 'invalid'),
  )
