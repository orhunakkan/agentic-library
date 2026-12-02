import '@tanstack/react-start/server-only'
import { READ_LIMITS, type ReadingPlace } from '~/shared/sync/sync'
import type { ApiPage, ApiPlace, ApiProgress } from '../../../shared/api/v1.ts'
import type { Db } from '../../db.ts'
import { readingPlaces } from '../../sync/read.ts'
import { listReading } from '../../sync/store.ts'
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

export const handleProgress = (request: Request) =>
  apiRead(request, 'api progress', async ({ session, db, url }) =>
    url.search === '' ? progressData(db, session.userId) : fail(400, 'invalid'),
  )
