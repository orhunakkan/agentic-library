import type { KoreaderSource } from '../koreader/source.ts'
import { isObject, isOneOf, isString, only } from '../lib/json-shape.ts'
import { searchText } from '../lib/search.ts'
import { AUTHOR_MAX, type DraftBook, TITLE_MAX } from './blocks.ts'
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
 * A title or author as compared: case-folded, accents stripped (NFKD), anything but letters and digits as one space,
 * trimmed. The signs that name something are read as words first: "&" as "and", and the endings of "C++" and "C#",
 * which would both be "C". It is lower-cased first, as `searchText` folds "ø" and "ł" only in lower case.
 */
export function comparable(text: string): string {
  return searchText(
    text
      .toLowerCase()
      .replaceAll('&', ' and ')
      .replaceAll('+', ' plus ')
      .replace(/(\p{L})#/gu, '$1 sharp '),
  )
}

/** What starts a subtitle: a colon, or the full-width one of Chinese and Japanese titles. */
const COLON = /[:：]/

/** A title without a leading "The", "A" or "An", and without a subtitle after ":". */
export function titleKey(title: string): string {
  return comparable(title.split(COLON, 1)[0] ?? '').replace(/^(?:the|an?) /, '')
}

/** What follows a title's first ":", as compared; empty when it has no subtitle. */
const subtitleKey = (title: string) => comparable(title.split(COLON).slice(1).join(' '))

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

/** A note in brackets at a title's end, such as "(Unabridged)" or "[2nd Edition]". */
const END_NOTE = /\s*(?:\([^()]*\)|\[[^[\]]*\])\s*$/

/** A title without the notes in brackets at its end; empty when it is nothing else. */
function withoutNotes(title: string): string {
  let rest = title.trim()
  while (END_NOTE.test(rest)) rest = rest.replace(END_NOTE, '')
  return rest
}

/**
 * The title to look a book up by: without the notes in brackets at its end and without its subtitle, as a site finds
 * nothing for a title with either. The title as it is when that leaves nothing.
 */
export function lookupTitle(title: string): string {
  return withoutNotes(withoutNotes(title).split(COLON, 1)[0] ?? '') || title
}

/** The names in an author field. A comma parts two names only between two words or more: "Tolkien, J.R.R." is one. */
function namesIn(author: string): string[] {
  const words = (part: string | undefined) => part?.trim().split(/\s+/).length ?? 0
  const names: string[] = []
  for (const group of author.split(/[;&]|\sand\s/i)) {
    const parts = group.split(',')
    let name = parts[0] ?? ''
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i] ?? ''
      if (words(parts[i - 1]) > 1 && words(part) > 1) {
        names.push(name)
        name = part
      } else name += `,${part}`
    }
    names.push(name)
  }
  return names
}

/**
 * The author to look a book up by, where a site takes a phrase: the first one named, with a surname written first turned
 * round, as "Austen, Jane" isn't how a site writes it.
 */
export function lookupAuthor(author: string): string {
  const [surname = '', forenames = ''] = (namesIn(author)[0] ?? '').split(',')
  return `${forenames.trim()} ${surname.trim()}`.trim()
}

/** A name's letters and digits, sorted, so neither the order of its parts nor the points after initials matter. */
const nameKey = (name: string) => Array.from(comparable(name).replaceAll(' ', '')).sort().join('')

/** Whether two author fields name the same author: the same name, or any one name of each. An empty one names nobody. */
export function sameAuthor(a: string, b: string): boolean {
  const keys = new Set([a, ...namesIn(a)].map(nameKey).filter(Boolean))
  return [b, ...namesIn(b)].some((name) => keys.has(nameKey(name)))
}

/** How well a match's title fits a book's: with the same subtitle or neither having one, or with one missing. */
export type TitleFit = 'exact' | 'close'

/**
 * How a site's match fits a book by title, or null when its main title or its subtitle is another. The match's subtitle
 * is its own field, else what follows the colon of its title. Notes in brackets at the end don't count.
 */
export function titleFit(
  book: { title: string },
  candidate: { title: string; subtitle: string | null },
): TitleFit | null {
  const key = titleKey(lookupTitle(book.title))
  if (!key || key !== titleKey(lookupTitle(candidate.title))) return null
  const wanted = subtitleKey(withoutNotes(book.title))
  const given = candidate.subtitle
    ? comparable(withoutNotes(candidate.subtitle))
    : subtitleKey(withoutNotes(candidate.title))
  if (wanted === given) return 'exact'
  return equalOrMissing(wanted, given) ? 'close' : null
}

type Read = Pick<DraftBook, 'title' | 'author' | 'details'>

/** Everything a file as read tells of its book, to ask whether the reader has it. */
export function duplicateQuery({ title, author, details }: Read, koreader: KoreaderSource | null): DuplicateQuery {
  return { partialMd5: koreader?.partialMd5 ?? null, isbn: details.isbn, title, author }
}

/**
 * What is sure enough to skip a file by in a queue, where the reader isn't asked. Not a PDF's ISBN, which is read off
 * its pages: the papers of one conference all print the proceedings'. Nor a title with no author, as two files called
 * "Notes" are two books.
 */
export function skipQuery(draft: Read, koreader: KoreaderSource | null): DuplicateQuery {
  const query = duplicateQuery(draft, koreader)
  return {
    ...query,
    isbn: koreader?.format === 'pdf' ? null : query.isbn,
    title: comparable(query.author) ? query.title : '',
  }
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
