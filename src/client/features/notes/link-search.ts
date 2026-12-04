import { isBookSlug } from '~/shared/content/book-slug'
import { fromStored, type PagePosition, parsePosition, toStored } from '~/shared/content/position'
import type { NoteLinkRequest } from '~/shared/notes/contract'
import { isUuid } from '~/shared/uuid'

/**
 * What the new note page reads from its address to attach the note: a book and a page of a chapter, a book and a
 * printed page, or a book and one of the reader's highlights. Every field is optional, so a plain link to the page
 * needs none; the parser keeps only a book with a place in it that parses, and drops the rest.
 */
export type NewNoteSearch = {
  book?: string
  chapter?: string
  page?: number
  printedPage?: number
  highlight?: string
}

/** A page number as an address carries it: a number, or digits when the parser left it a string. */
const asNumber = (value: unknown) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value)

/** Reads the new note page's search params, keeping only a book with a place in it that parses. */
export function parseNewNoteSearch(search: Record<string, unknown>): NewNoteSearch {
  const { book, highlight, chapter } = search
  if (!isBookSlug(book)) return {}
  if (typeof highlight === 'string' && isUuid(highlight)) return { book, highlight }
  const position = parsePosition(
    chapter === undefined ? { printedPage: asNumber(search.printedPage) } : { chapter, page: asNumber(search.page) },
  )
  return position ? newNoteSearch(book, position) : {}
}

/** The link a new note's create sends, from the page's parsed search params, or null for none. */
export function linkOfSearch({ book, highlight, chapter, page, printedPage }: NewNoteSearch): NoteLinkRequest | null {
  if (book === undefined) return null
  if (highlight !== undefined) return { book, highlight }
  if (chapter !== undefined && page !== undefined) return { book, position: fromStored(chapter, page) }
  return printedPage === undefined ? null : { book, position: fromStored(null, printedPage) }
}

/** The search params of the new note page for a note on a page of `book`, or on one of its highlights. */
export function newNoteSearch(book: string, at: PagePosition | { highlight: string }): NewNoteSearch {
  if ('highlight' in at) return { book, highlight: at.highlight }
  const { chapter, page } = toStored(at)
  return chapter === null ? { book, printedPage: page } : { book, chapter, page }
}
