import { isBookSlug } from '../content/book-slug.ts'
import { exactly, isObject, isOneOf } from '../lib/json-shape.ts'

/** Where a signed-in reader stands with a book, as `book_status` stores it. */
export const READING_STATUSES = ['to_read', 'reading', 'finished', 'did_not_finish'] as const

export type ReadingStatus = (typeof READING_STATUSES)[number]

export const isReadingStatus = (value: unknown): value is ReadingStatus => isOneOf(value, READING_STATUSES)

export const STATUS_LABELS: Record<ReadingStatus, string> = {
  to_read: 'To read',
  reading: 'Reading',
  finished: 'Finished',
  did_not_finish: 'Did not finish',
}

/** The most finished reads kept for one book. Past it the status still changes and the read isn't logged. */
export const MAX_READS_PER_BOOK = 100

/**
 * The status a book shows. A stored finished, did not finish or reading is kept. A stored to read becomes reading
 * once the book was opened after it was chosen (`placeAt`, the newest reading or listening place, in ms), so opening a
 * book moves it on without a write. A book with no row is reading when it has a place, and has no status otherwise.
 */
export function effectiveStatus(
  stored: { status: ReadingStatus; changedAt: number } | null,
  placeAt: number | null,
): ReadingStatus | null {
  if (stored === null) return placeAt === null ? null : 'reading'
  if (stored.status === 'to_read' && placeAt !== null && placeAt > stored.changedAt) return 'reading'
  return stored.status
}

/** A book's status as its page shows it, and as a change to it answers. */
export interface StatusView {
  status: ReadingStatus | null
  /** How many times the reader finished the book. */
  reads: number
  /** The newest finish, as an ISO date, or null when there is none. */
  finishedAt: string | null
  /** Where the reader stopped when they didn't finish it: null when there is no place, or it is gone. */
  stopped: { label: string; href: string } | null
}

/** What a book's page shows of its status: nothing signed out, a notice when it can't be read, and otherwise the status. */
export type BookStatusState = { state: 'hidden' } | { state: 'unavailable' } | ({ state: 'ready' } & StatusView)

export type StatusBody = { book: string; status: ReadingStatus | null } | { book: string; intent: 'read_again' }

export function parseStatusBody(value: unknown): StatusBody | null {
  if (!isObject(value)) return null
  if (exactly(value, ['book', 'intent'])) {
    const { book, intent } = value
    return isBookSlug(book) && intent === 'read_again' ? { book, intent } : null
  }
  if (!exactly(value, ['book', 'status'])) return null
  const { book, status } = value
  if (!isBookSlug(book)) return null
  if (status !== null && !isReadingStatus(status)) return null
  return { book, status }
}

export type StatusErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'failed'
