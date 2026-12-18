import '@tanstack/react-start/server-only'
import { msg } from '@lingui/core/macro'
import { privateBookHref } from '../../shared/content/book-slug.ts'
import { titleFileBase } from '../../shared/import/slug.ts'
import { isUuid } from '../../shared/uuid.ts'
import { NO_STORE, requestIp, retryAfterHeader, sessionForRequest, toSignIn } from '../auth.ts'
import { type Db, getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import type { LocaleAccount } from '../i18n/locale.ts'
import { FAILED, NOT_FOUND, pageText } from '../i18n/text-answer.ts'
import { take } from '../quota.ts'
import { BOOK_DOWNLOAD_LIMIT } from '../rate-limit.ts'
import { logError } from '../redact.ts'
import { isReadyTextBook } from '../user-books.ts'
import { buildEpub } from './epub.ts'
import { loadEpubSource } from './source.ts'

const { max } = BOOK_DOWNLOAD_LIMIT
const LIMITED = msg`You’ve downloaded ${max} books in the last hour. Try again later.`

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

/**
 * The reader's own ready text book as an EPUB file to download, or a 404 when it isn't one. Each download takes one
 * unit of the hourly `book-download` quota, checked only once the book is known to be theirs and ready; `detail`
 * goes into the quota's `book.downloaded` event beside the book's id. A refusal is in `account`'s language, or the
 * request's: an e-reader that downloads by OPDS has no account here, so its own languages decide.
 */
export async function epubResponse(
  db: Pool,
  userId: number,
  id: string,
  { request, account, detail = {} }: { request: Request; account: LocaleAccount; detail?: Record<string, string> },
): Promise<Response> {
  const notFound = () => pageText(request, account, 404, NOT_FOUND)
  if (!(await isReadyTextBook(db, userId, id))) return notFound()
  const now = new Date()
  const ip = requestIp(request)
  const taken = await take(db, userId, 'book-download', { now, ip, detail: { book: id, ...detail } })
  if (!taken.ok) {
    const response = await pageText(request, account, 429, LIMITED)
    response.headers.set('retry-after', retryAfterHeader(taken.retryAt, now.getTime()))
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
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!isUuid(id)) return pageText(request, session, 404, NOT_FOUND)
  if (!session) return toSignIn(privateBookHref(id))
  try {
    return await epubResponse(getDb(), session.userId, id, { request, account: session })
  } catch (error) {
    logError('book download', error)
    return await pageText(request, session, 500, FAILED)
  }
}
