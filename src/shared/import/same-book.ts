import { isObject, isOneOf, isString, only } from '../lib/json-shape.ts'
import { searchText } from '../lib/search.ts'
import { AUTHOR_MAX, TITLE_MAX } from './blocks.ts'
import { normalizeIsbn } from './isbn.ts'

/** What shows that a file is of a book the reader already has: the same file, the same ISBN, or title and author. */
const DUPLICATE_BY = ['file', 'isbn', 'title'] as const
export type DuplicateBy = (typeof DUPLICATE_BY)[number]

/** A book the reader already has, and how it was found. */
export interface Duplicate {
  id: string
  title: string
  author: string
  by: DuplicateBy
}

/** What a file about to be imported tells of its book; the fingerprint is null for a file KOReader can't sync. */
export interface DuplicateQuery {
  partialMd5: string | null
  isbn: string | null
  title: string
  author: string
}

/**
 * A title or author as compared: case-folded, accents stripped (NFKD), "&" read as "and", anything but letters and
 * digits as one space, trimmed. It is lower-cased first, as `searchText` folds "ø" and "ł" only in lower case.
 */
export function comparable(text: string): string {
  return searchText(text.toLowerCase().replaceAll('&', ' and '))
}

/** A title without a leading "The", "A" or "An", and without a subtitle after ":". */
export function titleKey(title: string): string {
  return comparable(title.split(':', 1)[0] ?? '').replace(/^(?:the|an?) /, '')
}

/** What follows a title's first ":", as compared; empty when it has no subtitle. */
const subtitleKey = (title: string) => comparable(title.split(':').slice(1).join(':'))

/** Whether two keys are equal, or one is missing. */
const equalOrMissing = (a: string, b: string) => a === '' || b === '' || a === b

/**
 * Whether two books are the same by title and author: the same title, and the same author unless either has none. Two
 * different subtitles make two books, as the volumes of "The Lord of the Rings" are.
 */
export function sameTitleAndAuthor(
  a: Pick<DuplicateQuery, 'title' | 'author'>,
  b: Pick<DuplicateQuery, 'title' | 'author'>,
): boolean {
  const key = titleKey(a.title)
  return (
    key !== '' &&
    key === titleKey(b.title) &&
    equalOrMissing(subtitleKey(a.title), subtitleKey(b.title)) &&
    equalOrMissing(comparable(a.author), comparable(b.author))
  )
}

const MD5 = /^[0-9a-f]{32}$/

/**
 * A query as checked: its ISBN as the library stores it, or null when it isn't valid, and its title and author cut to
 * the library's lengths, so a file with a long title is still checked. Null for anything that isn't a query.
 */
export function parseDuplicateQuery(value: unknown): DuplicateQuery | null {
  if (!isObject(value) || !only(value, ['partialMd5', 'isbn', 'title', 'author'])) return null
  const { partialMd5, isbn, title, author } = value
  if (partialMd5 !== null && !(isString(partialMd5) && MD5.test(partialMd5))) return null
  if (isbn !== null && !isString(isbn)) return null
  if (!isString(title) || !isString(author)) return null
  return {
    partialMd5,
    isbn: isbn === null ? null : normalizeIsbn(isbn),
    title: title.slice(0, TITLE_MAX),
    author: author.slice(0, AUTHOR_MAX),
  }
}

/** The book in the server's answer, or null when it names none. */
export function parseDuplicate(value: unknown): Duplicate | null {
  if (!isObject(value)) return null
  const { id, title, author, by } = value
  if (!isString(id) || !isString(title) || !isString(author) || !isOneOf(by, DUPLICATE_BY)) return null
  return { id, title, author, by }
}
