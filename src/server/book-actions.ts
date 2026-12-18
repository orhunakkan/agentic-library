import '@tanstack/react-start/server-only'
import { checkBookUpload, checkChapterUpload, UploadError } from '../shared/import/blocks.ts'
import { MAX_CHAPTER_REQUEST_BYTES, MAX_CHAPTERS, MAX_META_REQUEST_BYTES } from '../shared/import/limits.ts'
import { isObject } from '../shared/lib/json-shape.ts'
import { isUuid } from '../shared/uuid.ts'
import { take } from './articles/pending.ts'
import { scheduleSummary } from './articles/summary.ts'
import { forgetBookAudio } from './audiobooks/files.ts'
import { recordEvent } from './audit.ts'
import { noStoreJson, requestIp, seeOther } from './auth.ts'
import { setTitleLookup } from './book-details/offers.ts'
import { chapterPages } from './chapter-pages.ts'
import { getConfig } from './config.ts'
import type { Db } from './db.ts'
import { type Codes, signedInEndpoints, signedInForm } from './signed-in.ts'
import { deleteBook, finishImport, startImport, storeChapter } from './user-books.ts'
import { nudgeWebhooks } from './webhooks/schedule.ts'

export type ImportErrorCode =
  | 'signed-out'
  | 'not-found'
  | 'invalid'
  | 'too-long'
  | 'empty'
  | 'request-too-large'
  | 'book-too-large'
  | 'article-too-large'
  | 'quota'
  | 'rate'
  | 'incomplete'
  | 'unavailable'
  | 'failed'

export const IMPORT_CODES: Codes<ImportErrorCode> = {
  signedOut: 'signed-out',
  invalid: 'invalid',
  notFound: 'not-found',
  failed: 'failed',
  tooLarge: 'request-too-large',
}

const imports = signedInEndpoints<ImportErrorCode>({ maxBytes: MAX_META_REQUEST_BYTES, codes: IMPORT_CODES })
const { fail } = imports
const notFound = () => fail(404, 'not-found')

function checked<T>(check: () => T): T | Response {
  try {
    return check()
  } catch (error) {
    if (error instanceof UploadError) return fail(400, error.code)
    throw error
  }
}

function articleOf(value: unknown): { book: unknown; article: string | null | undefined } {
  if (!isObject(value) || !('article' in value)) return { book: value, article: undefined }
  const { article, ...book } = value
  return { book, article: typeof article === 'string' && isUuid(article) ? article : null }
}

function parseStart(value: unknown) {
  const { book, article } = articleOf(value)
  if (article === null) return null
  return checked(() => ({ book: checkBookUpload(book, MAX_CHAPTERS), article }))
}

export const handleNewBook = (request: Request) =>
  imports.post(request, { log: 'book import start', parse: parseStart }, async ({ session, db, input }) => {
    const { book, article } = input
    const { userId } = session
    const pending = article ? await take(db, userId, article) : null
    if (article && !pending) return noStoreJson(409, { error: 'expired' })
    const start = pending ? { url: pending.url } : undefined
    const result = await startImport(db, userId, book, new Date(), getConfig().limits, start)
    if (!result.ok) {
      if (result.reason === 'room') return noStoreJson(409, { error: 'quota', scope: 'user', max: result.max })
      if (result.reason === 'exists') return noStoreJson(409, { error: 'exists', id: result.id })
      const scope = start ? 'articles' : 'books'
      if (result.reason === 'quota') return noStoreJson(409, { error: 'quota', scope, max: result.max })
      const retryAt = result.retryAt.toISOString()
      return noStoreJson(429, start ? { error: 'limited', retryAt } : { error: 'rate', retryAt })
    }
    return noStoreJson(201, { id: result.id, imageBytesLeft: result.imageBytesLeft })
  })

export const handleChapter = (request: Request, id: string, position: string) =>
  imports.post(
    request,
    {
      log: 'book import chapter',
      signedOut: 404,
      body: { json: MAX_CHAPTER_REQUEST_BYTES },
      before: () => (isUuid(id) && /^\d{1,4}$/.test(position) ? undefined : notFound()),
      parse: (value) => checked(() => checkChapterUpload(value)),
    },
    async ({ session, db, input: chapter }) => {
      const pages = await chapterPages(db, session.userId, id, chapter)
      if (typeof pages === 'string') return fail(400, pages)
      const { limits } = getConfig()
      const result = await storeChapter(
        db,
        session.userId,
        id,
        Number(position),
        { title: chapter.title, pages },
        limits,
      )
      if (result === 'missing') return notFound()
      if (result === 'position') return fail(400, 'invalid')
      if (result === 'too-big') return fail(413, 'book-too-large')
      if (result === 'article-too-big')
        return noStoreJson(413, { error: 'article-too-large', max: limits.articleTextBytes })
      return noStoreJson(200, { ok: true })
    },
  )

export const handleFinish = (request: Request, id: string) =>
  imports.post(
    request,
    {
      log: 'book import finish',
      signedOut: 404,
      body: 'none',
      before: () => (isUuid(id) ? undefined : notFound()),
    },
    async ({ session, db }) => {
      const result = await finishImport(db, session.userId, id, requestIp(request))
      if (result === 'missing') return notFound()
      if (result === 'incomplete') return fail(409, 'incomplete')
      if (result !== 'ok') return noStoreJson(409, { error: 'exists', id: result.exists })
      scheduleSummary(session.userId, id)
      nudgeWebhooks()
      return noStoreJson(200, { ok: true })
    },
  )

/**
 * Deletes one of the reader's own books, its audio files with it, and logs that; false when they have no such book.
 * My books and the library's select mode both delete a book this way.
 */
export async function deleteOwnBook(
  db: Db,
  audit: { userId: number; ip: string | null },
  bookId: string,
): Promise<boolean> {
  if (!(await deleteBook(db, audit.userId, bookId))) return false
  await forgetBookAudio(audit.userId, bookId)
  await recordEvent(db, 'book.deleted', { ...audit, detail: { bookId } })
  return true
}

export const handleBooksForm = (request: Request) =>
  signedInForm(request, { log: 'my books form', next: '/account/books' }, async ({ session, db, form }) => {
    const intent = form.get('intent')
    if (intent === 'title-lookup-on' || intent === 'title-lookup-off') {
      const on = intent === 'title-lookup-on'
      if (await setTitleLookup(db, session.userId, on))
        await recordEvent(db, 'book.title_lookup_changed', {
          userId: session.userId,
          ip: requestIp(request),
          detail: { on },
        })
      return seeOther(`/account/books?status=${intent}`)
    }
    const id = form.get('id')
    if (intent !== 'delete' || typeof id !== 'string' || !isUuid(id)) return seeOther('/account/books?error=invalid')
    const deleted = await deleteOwnBook(db, { userId: session.userId, ip: requestIp(request) }, id)
    return seeOther(deleted ? '/account/books?status=deleted' : '/account/books?error=missing')
  })
