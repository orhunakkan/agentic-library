import { isBookSlug } from '../content/book-slug.ts'
import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject, isOneOf } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'
import { MAX_QUEUE } from './limits.ts'

/** Where added books go: after the last one queued, or before the first. */
export type QueueAt = 'end' | 'next'

export type QueueChange =
  /** 1–200 slugs. */
  | { intent: 'add'; books: string[]; at: QueueAt }
  | { intent: 'add-shelf'; shelf: string; at: QueueAt }
  | { intent: 'remove'; book: string }
  /** 1–200 slugs: the books named go first, in this order, and the rest keep their places after them. */
  | { intent: 'order'; books: string[] }
  | { intent: 'clear' }

export interface QueueItem {
  /** The slug: u-<uuid> for the reader's own books and articles. */
  book: string
  title: string
  author: string
  kind: 'book' | 'article'
  href: string
}

export type QueueState = { state: 'ready'; items: QueueItem[] } | { state: 'signed_out' | 'unavailable' }

/** Every change answers the queue as it now is. */
export interface QueueAnswer {
  items: QueueItem[]
}

export type QueueErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'full' | 'failed'

export type QueueErrorAnswer = { error: Exclude<QueueErrorCode, 'full'> } | { error: 'full'; max: number }

const AT = ['end', 'next'] as const

const isSlugList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length >= 1 && value.length <= MAX_QUEUE && value.every(isBookSlug)

export function parseQueueChange(value: unknown): QueueChange | null {
  if (!isObject(value)) return null
  switch (value.intent) {
    case 'add':
      return exactly(value, ['intent', 'books', 'at']) && isSlugList(value.books) && isOneOf(value.at, AT)
        ? { intent: 'add', books: value.books, at: value.at }
        : null
    case 'add-shelf':
      return exactly(value, ['intent', 'shelf', 'at']) &&
        typeof value.shelf === 'string' &&
        isUuid(value.shelf) &&
        isOneOf(value.at, AT)
        ? { intent: 'add-shelf', shelf: value.shelf, at: value.at }
        : null
    case 'remove':
      return exactly(value, ['intent', 'book']) && isBookSlug(value.book)
        ? { intent: 'remove', book: value.book }
        : null
    case 'order':
      return exactly(value, ['intent', 'books']) && isSlugList(value.books)
        ? { intent: 'order', books: value.books }
        : null
    case 'clear':
      return exactly(value, ['intent']) ? { intent: 'clear' } : null
    default:
      return null
  }
}

/** Changes the reader's listening queue, and answers it as it now is. */
export const LISTEN_QUEUE = endpoint<QueueChange, QueueAnswer, QueueErrorAnswer>()({
  path: '/account/listen-queue',
  parse: parseQueueChange,
})
