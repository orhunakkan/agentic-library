import '@tanstack/react-start/server-only'
import {
  type Duplicate,
  type DuplicateBy,
  type DuplicateQuery,
  parseDuplicateQuery,
  sameTitleAndAuthor,
} from '../../shared/import/same-book.ts'
import { noStoreJson } from '../auth.ts'
import type { Db } from '../db.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { type ImportedBook, importedBooks } from '../user-books.ts'

/**
 * The reader's own ready text book, not an article or an audiobook, that a file is of: the one imported from the same
 * file, else one with the same ISBN, else one with the same title and author. The newest when several match. Every
 * book is read once and compared here, which the instance's limit on a reader's books keeps short.
 */
export async function findDuplicate(db: Db, userId: number, query: DuplicateQuery): Promise<Duplicate | null> {
  const books = await importedBooks(db, userId)
  const { partialMd5, isbn } = query
  const matches: [DuplicateBy, (book: ImportedBook) => boolean][] = [
    ['file', (book) => partialMd5 !== null && book.partialMd5 === partialMd5],
    ['isbn', (book) => isbn !== null && book.isbn === isbn],
    ['title', (book) => sameTitleAndAuthor(book, query)],
  ]
  for (const [by, matchesBook] of matches) {
    const book = books.find(matchesBook)
    if (book) return { id: book.id, title: book.title, author: book.author, by }
  }
  return null
}

/** A title of 300 characters and an author of 200, at three bytes each, with the fingerprint and ISBN. */
const MAX_BODY_BYTES = 2 * 1024

const duplicates = signedInEndpoints<'signed_out' | 'invalid' | 'not_found' | 'failed'>({ maxBytes: MAX_BODY_BYTES })

/** `POST /account/books/duplicates`: the book the reader already has of a file they are about to import, or null. */
export const handleDuplicates = (request: Request) =>
  duplicates.post(request, { log: 'duplicate books', parse: parseDuplicateQuery }, async ({ session, db, input }) =>
    noStoreJson(200, { duplicate: await findDuplicate(db, session.userId, input) }),
  )
