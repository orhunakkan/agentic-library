import { defaultParseSearch } from '@tanstack/react-router'
import { isBookSlug } from '../content/book-slug.ts'
import { isOneOf } from '../lib/json-shape.ts'
import { isReadingStatus, type ReadingStatus } from '../reading-status/status.ts'
import { isUuid } from '../uuid.ts'

/** What the library's select mode can do with the ticked books. */
export const BULK_INTENTS = ['shelve', 'status', 'remove', 'download'] as const

export type BulkIntent = (typeof BULK_INTENTS)[number]

/** The most books one form acts on. */
export const MAX_BULK_BOOKS = 200

/** Why a bulk action was refused, as the library's address carries it back. */
export const BULK_ERRORS = ['invalid', 'limit', 'missing', 'no-epubs', 'too-many', 'rate'] as const

export type BulkError = (typeof BULK_ERRORS)[number]

/** The longest search the library keeps in its address. */
export const QUERY_MAX = 120

export type BulkForm =
  | { intent: 'shelve'; books: string[]; shelf: string }
  | { intent: 'status'; books: string[]; status: ReadingStatus | null }
  | { intent: 'remove'; books: string[]; deleteOwn: boolean }
  | { intent: 'download'; books: string[] }

/** The part of the library's search that a bulk action sends the reader back to. */
export type BulkBack = Record<string, string>

const BACK_KEYS = ['q', 'filter', 'sort', 'status'] as const

/**
 * The library's search from the form's `back` field: only the four keys the page keeps, each as short text. The page
 * checks them again when it loads.
 */
export function bulkBack(raw: unknown): BulkBack {
  if (typeof raw !== 'string') return {}
  const search: Record<string, unknown> = defaultParseSearch(raw)
  return Object.fromEntries(
    BACK_KEYS.flatMap((key) => {
      const value = search[key]
      return typeof value === 'string' && value.length <= QUERY_MAX ? [[key, value]] : []
    }),
  )
}

function booksOf(form: FormData): string[] | null {
  const books = [...new Set(form.getAll('book'))]
  return books.length >= 1 && books.length <= MAX_BULK_BOOKS && books.every(isBookSlug) ? books : null
}

/**
 * Reads the library's select mode form, or null when any of it is wrong. The one form sends every control's value
 * whichever button was pressed, so only the fields of the pressed action are checked.
 */
export function parseBulkForm(form: FormData): (BulkForm & { back: BulkBack }) | null {
  const intent = form.get('intent')
  const books = booksOf(form)
  if (!books || !isOneOf(intent, BULK_INTENTS)) return null
  const back = bulkBack(form.get('back'))
  switch (intent) {
    case 'shelve': {
      const shelf = form.get('shelf')
      return typeof shelf === 'string' && isUuid(shelf) ? { intent, books, shelf, back } : null
    }
    case 'status': {
      const status = form.get('status')
      if (status === 'none') return { intent, books, status: null, back }
      return isReadingStatus(status) ? { intent, books, status, back } : null
    }
    case 'remove': {
      const deleteOwn = form.get('delete-own')
      return deleteOwn === null || deleteOwn === 'on' ? { intent, books, deleteOwn: deleteOwn === 'on', back } : null
    }
    case 'download':
      return { intent, books, back }
  }
}
