import '@tanstack/react-start/server-only'
import { defaultStringifySearch } from '@tanstack/react-router'
import { type BulkBack, type BulkError, type BulkForm, bulkBack, parseBulkForm } from '~/shared/library/bulk'
import { forgetBookAudio } from '../audiobooks/files.ts'
import { recordEvent } from '../audit.ts'
import { requestIp, seeOther } from '../auth.ts'
import { openBook } from '../books/book.ts'
import { refFor } from '../books/ref.ts'
import type { Pool } from '../db.ts'
import { setStatus } from '../reading-status/store.ts'
import { setRemoved } from '../removed-books/store.ts'
import { catalogueBook, catalogueBooks } from '../repository.ts'
import { addShelfBooks } from '../shelves/store.ts'
import { signedInForm } from '../signed-in.ts'
import { deleteBook } from '../user-books.ts'

type FormOf<I extends BulkForm['intent']> = Extract<BulkForm, { intent: I }>

/** Who asked, and where in the database their books are. */
interface Reader {
  db: Pool
  userId: number
  ip: string | null
}

/** What a bulk action came to, as the library's address tells the page. */
type Outcome =
  | { error: BulkError }
  | { done: 'shelve'; count: number; skipped: number; shelf: string }
  | { done: 'status'; count: number; skipped: number; set: string }
  | { done: 'remove'; count: number; skipped: number; kept: number }

/** The library in select mode, at the search the reader came from, with the outcome for its notice. */
const toLibrary = (back: BulkBack, outcome: Outcome) =>
  seeOther(`/library${defaultStringifySearch({ ...back, select: 1, ...outcome })}`)

async function shelve({ db, userId }: Reader, { books, shelf }: FormOf<'shelve'>): Promise<Outcome> {
  const catalogue = await catalogueBooks()
  const refs = books.map(refFor).filter((ref) => ref.slug === null || catalogue.has(ref.slug))
  const result = await addShelfBooks(db, userId, shelf, refs)
  if (result === 'missing') return { error: 'missing' }
  if (result === 'smart') return { error: 'invalid' }
  if (result === 'limit-books') return { error: 'limit' }
  return { done: 'shelve', count: result.added, skipped: books.length - result.added, shelf }
}

async function changeStatuses({ db, userId }: Reader, { books, status }: FormOf<'status'>): Promise<Outcome> {
  let count = 0
  for (const slug of books) {
    const book = await openBook(db, userId, slug)
    if (book && (await setStatus(db, userId, book.ref, status)) === 'ok') count += 1
  }
  return { done: 'status', count, skipped: books.length - count, set: status ?? 'none' }
}

/** Hides catalogue books, which the reader can restore, and deletes their own for good only when they asked to. */
async function remove({ db, userId, ip }: Reader, { books, deleteOwn }: FormOf<'remove'>): Promise<Outcome> {
  let count = 0
  let kept = 0
  for (const slug of books) {
    const { userBookId } = refFor(slug)
    if (userBookId === null) {
      if (!(await catalogueBook(slug))) continue
      await setRemoved(db, userId, slug, true)
      count += 1
    } else if (!deleteOwn) {
      kept += 1
    } else if (await deleteBook(db, userId, userBookId)) {
      await forgetBookAudio(userId, userBookId)
      await recordEvent(db, 'book.deleted', { userId, ip, detail: { bookId: userBookId } })
      count += 1
    }
  }
  return { done: 'remove', count, skipped: books.length - count - kept, kept }
}

/** `POST /account/library/bulk`: the library's select mode form, which acts on every ticked book. */
export const handleLibraryBulk = (request: Request) =>
  signedInForm(request, { log: 'library bulk', next: '/library' }, async ({ session, db, form }) => {
    const input = parseBulkForm(form)
    if (!input) return toLibrary(bulkBack(form.get('back')), { error: 'invalid' })
    const reader: Reader = { db, userId: session.userId, ip: requestIp(request) }
    switch (input.intent) {
      case 'shelve':
        return toLibrary(input.back, await shelve(reader, input))
      case 'status':
        return toLibrary(input.back, await changeStatuses(reader, input))
      case 'remove':
        return toLibrary(input.back, await remove(reader, input))
      case 'download':
        return toLibrary(input.back, { error: 'invalid' })
    }
  })
