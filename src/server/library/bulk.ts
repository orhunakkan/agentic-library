import '@tanstack/react-start/server-only'
import { defaultStringifySearch } from '@tanstack/react-router'
import { type BulkBack, type BulkError, type BulkForm, bulkBack, parseBulkForm } from '~/shared/library/bulk'
import { forgetBookAudio } from '../audiobooks/files.ts'
import { recordEvent } from '../audit.ts'
import { NO_STORE, requestIp, seeOther } from '../auth.ts'
import { epubFile } from '../book-files/download.ts'
import { type ZipWriteEntry, zipStream } from '../book-files/zip-writer.ts'
import { ownedRefs, playableRefs } from '../books/book.ts'
import { refFor } from '../books/ref.ts'
import type { Pool } from '../db.ts'
import { takeMany } from '../quota.ts'
import { BOOK_DOWNLOAD_LIMIT } from '../rate-limit.ts'
import { setStatus } from '../reading-status/store.ts'
import { logError } from '../redact.ts'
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
  | { error: Exclude<BulkError, 'rate'> }
  | { error: 'rate'; retry: string }
  | { done: 'shelve'; count: number; skipped: number; shelf: string }
  | { done: 'status'; count: number; skipped: number; set: string }
  | { done: 'remove'; count: number; deleted: number; skipped: number; kept: number }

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
  const catalogue = await catalogueBooks()
  let count = 0
  for (const ref of books.map(refFor)) {
    if (ref.slug !== null && !catalogue.has(ref.slug)) continue
    if ((await setStatus(db, userId, ref, status)) === 'ok') count += 1
  }
  return { done: 'status', count, skipped: books.length - count, set: status ?? 'none' }
}

/**
 * Hides catalogue books, which the reader can restore, and deletes their own for good only when they asked to. `count`
 * is both together.
 */
async function remove({ db, userId, ip }: Reader, { books, deleteOwn }: FormOf<'remove'>): Promise<Outcome> {
  const kept = deleteOwn
    ? 0
    : (await ownedRefs(db, userId, books.map(refFor))).filter((ref) => ref.userBookId !== null).length
  let hidden = 0
  let deleted = 0
  for (const slug of books) {
    const { userBookId } = refFor(slug)
    if (userBookId === null) {
      if (!(await catalogueBook(slug))) continue
      await setRemoved(db, userId, slug, true)
      hidden += 1
    } else if (deleteOwn && (await deleteBook(db, userId, userBookId))) {
      await forgetBookAudio(userId, userBookId)
      await recordEvent(db, 'book.deleted', { userId, ip, detail: { bookId: userBookId } })
      deleted += 1
    }
  }
  const count = hidden + deleted
  return { done: 'remove', count, deleted, skipped: books.length - count - kept, kept }
}

/** Each book's EPUB, built only when the ZIP asks for it, under a name of its own. A book deleted since is left out. */
async function* epubEntries({ db, userId }: Reader, ids: readonly string[], now: Date): AsyncGenerator<ZipWriteEntry> {
  const uses = new Map<string, number>()
  for (const id of ids) {
    const file = await epubFile(db, userId, id, now)
    if (!file) continue
    const use = (uses.get(file.fileName) ?? 0) + 1
    uses.set(file.fileName, use)
    yield { name: use === 1 ? file.fileName : file.fileName.replace(/\.epub$/, ` (${use}).epub`), data: file.bytes }
  }
}

/** Passes `stream` on, then calls `ended` once with the bytes sent: at its end, when it fails, or when the reader stops. */
function whenEnded(
  stream: ReadableStream<Uint8Array>,
  ended: (bytes: number) => Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader()
  let bytes = 0
  let end: Promise<void> | null = null
  const finish = () => {
    end ??= ended(bytes)
    return end
  }
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { done, value } = await reader.read()
          if (!done) {
            bytes += value.length
            controller.enqueue(value)
            return
          }
        } catch (error) {
          logError('library bulk', error)
          await finish()
          throw error
        }
        await finish()
        controller.close()
      },
      async cancel(reason) {
        await reader.cancel(reason)
        await finish()
      },
    },
    { highWaterMark: 0 },
  )
}

/**
 * The reader's own text books and articles as one ZIP of EPUBs, built and sent one at a time. It spends one
 * `book-download` unit a book, as downloading each from its page would.
 */
async function download(reader: Reader, { books }: FormOf<'download'>): Promise<Outcome | Response> {
  const { db, userId, ip } = reader
  const refs = await playableRefs(db, userId, books.map(refFor))
  const ids = refs.flatMap((ref) => (ref.userBookId === null ? [] : [ref.userBookId]))
  if (ids.length === 0) return { error: 'no-epubs' }
  if (ids.length > BOOK_DOWNLOAD_LIMIT.max) return { error: 'too-many' }
  const now = new Date()
  const taken = await takeMany(db, userId, 'book-download', ids.length, { now, ip, detail: { books: ids, bulk: true } })
  if (!taken.ok) return { error: 'rate', retry: taken.retryAt.toISOString() }
  const zip = whenEnded(zipStream(epubEntries(reader, ids, now), now), (bytes) =>
    taken.settle({ bytes }).catch((error) => logError('library bulk', error)),
  )
  return new Response(zip as ReadableStream<Uint8Array<ArrayBuffer>>, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="folio-books-${now.toISOString().slice(0, 10)}.zip"`,
      'cache-control': NO_STORE,
      'x-content-type-options': 'nosniff',
    },
  })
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
      case 'download': {
        const result = await download(reader, input)
        return result instanceof Response ? result : toLibrary(input.back, result)
      }
    }
  })
