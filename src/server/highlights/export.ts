import '@tanstack/react-start/server-only'
import type { CitationStyle } from '~/shared/highlights/citation'
import { parseExportQuery } from '~/shared/highlights/export-query'
import {
  type ExportAllBook,
  type ExportBook,
  exportAllFileName,
  exportFileName,
  toMarkdown,
  toMarkdownAll,
} from '~/shared/highlights/markdown'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { attachment, noStoreText, sessionForRequest, toSignIn } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import { getConfig } from '../config.ts'
import { type Db, getDb, isDatabaseConfigured } from '../db.ts'
import { logError } from '../redact.ts'
import { highlightsFor, resolvedHighlights } from './resolve.ts'
import { exportSources } from './sources.ts'
import { bookSummaries } from './store.ts'

const FAILED = 'Something went wrong. Try again in a few minutes.'

const MARKDOWN = 'text/markdown; charset=utf-8'

/** `books` with what a citation names, looked up only when a citation is asked for. */
async function withSources<T extends ExportBook>(
  db: Db,
  userId: number,
  books: readonly T[],
  cite: CitationStyle | null,
): Promise<T[]> {
  if (!cite) return [...books]
  const sources = await exportSources(db, userId, books)
  return books.map((book) => ({ ...book, source: sources.get(book.slug) }))
}

export async function handleExport(request: Request, slug: string): Promise<Response> {
  if (!isBookSlug(slug)) return noStoreText(404, 'Not found')
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!session) return toSignIn(`/account/highlights?book=${slug}`)
  try {
    const db = getDb()
    const book = await openTextBook(db, session.userId, slug)
    if (!book) return noStoreText(404, 'Not found')
    const { cite } = parseExportQuery(new URL(request.url).searchParams)
    const highlights = await resolvedHighlights(db, session.userId, book)
    const exported: ExportBook = { slug, title: book.title, author: book.author }
    if (cite) exported.source = (await exportSources(db, session.userId, [exported])).get(slug)
    const markdown = toMarkdown(exported, highlights, {
      origin: getConfig().appOrigin,
      now: new Date(),
      cite,
    })
    return attachment(markdown, exportFileName(slug, book.title), MARKDOWN)
  } catch (error) {
    logError('highlights export', error)
    return noStoreText(500, FAILED)
  }
}

export async function handleExportAll(request: Request): Promise<Response> {
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!session) return toSignIn('/account/highlights')
  try {
    const db = getDb()
    const books: ExportAllBook[] = []
    for (const summary of await bookSummaries(db, session.userId)) {
      const found = await highlightsFor(db, session.userId, slugOf(summary.book))
      if (found) books.push({ ...found.book, highlights: found.highlights })
    }
    const { cite } = parseExportQuery(new URL(request.url).searchParams)
    const cited = await withSources(db, session.userId, books, cite)
    const now = new Date()
    return attachment(
      toMarkdownAll(cited, { origin: getConfig().appOrigin, now, cite }),
      exportAllFileName(now),
      MARKDOWN,
    )
  } catch (error) {
    logError('highlights export all', error)
    return noStoreText(500, FAILED)
  }
}
