import '@tanstack/react-start/server-only'
import { privateBookHref } from '../../shared/content/book-slug.ts'
import { titleFileBase } from '../../shared/import/slug.ts'
import { isUuid } from '../../shared/uuid.ts'
import { NO_STORE, noStoreText, requestIp, sessionForRequest, toSignIn } from '../auth.ts'
import type { Db } from '../db.ts'
import { getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { take } from '../quota.ts'
import { BOOK_DOWNLOAD_LIMIT } from '../rate-limit.ts'
import { logError } from '../redact.ts'
import { isReadyTextBook } from '../user-books.ts'
import { buildEpub } from './epub.ts'
import { loadEpubSource } from './source.ts'

const FAILED = 'Something went wrong. Try again in a few minutes.'
const LIMITED = `You’ve downloaded ${BOOK_DOWNLOAD_LIMIT.max} books in the last hour. Try again later.`

/** A book's EPUB and the name to save it as, or null when the reader can't download it. Built for each request. */
export async function epubFile(
  db: Db,
  userId: number,
  bookId: string,
  now: Date,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; fileName: string } | null> {
  const source = await loadEpubSource(db, userId, bookId)
  if (!source) return null
  return { bytes: buildEpub(source, now), fileName: `${titleFileBase(source.title)}.epub` }
}

const notFound = () => noStoreText(404, 'Not found')

/**
 * The reader's own ready text book as an EPUB file to download, or a 404 when it isn't one. Each download takes one
 * unit of the hourly `book-download` quota, checked only once the book is known to be theirs and ready; `detail`
 * goes into the quota's `book.downloaded` event beside the book's id.
 */
export async function epubResponse(
  db: Pool,
  userId: number,
  id: string,
  { ip, detail = {} }: { ip: string | null; detail?: Record<string, string> },
): Promise<Response> {
  if (!(await isReadyTextBook(db, userId, id))) return notFound()
  const now = new Date()
  const taken = await take(db, userId, 'book-download', { now, ip, detail: { book: id, ...detail } })
  if (!taken.ok) {
    const response = noStoreText(429, LIMITED)
    response.headers.set(
      'retry-after',
      String(Math.max(1, Math.ceil((taken.retryAt.getTime() - now.getTime()) / 1000))),
    )
    return response
  }
  const file = await epubFile(db, userId, id, now)
  if (!file) return notFound()
  await taken.settle({ bytes: file.bytes.length })
  return new Response(file.bytes, {
    headers: {
      'content-type': 'application/epub+zip',
      'content-disposition': `attachment; filename="${file.fileName}"`,
      'cache-control': NO_STORE,
      'x-content-type-options': 'nosniff',
    },
  })
}

/** `GET /account/books/<id>/epub`: the reader's own book or article as an EPUB file, signed in by the cookie. */
export async function handleEpubDownload(request: Request, id: string): Promise<Response> {
  if (!isUuid(id)) return notFound()
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!session) return toSignIn(privateBookHref(id))
  try {
    return await epubResponse(getDb(), session.userId, id, { ip: requestIp(request) })
  } catch (error) {
    logError('book download', error)
    return noStoreText(500, FAILED)
  }
}
