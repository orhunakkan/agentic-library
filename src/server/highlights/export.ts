import '@tanstack/react-start/server-only'
import type { CitationSource } from '~/shared/highlights/citation'
import { toCsv } from '~/shared/highlights/csv'
import { type ExportFormat, parseExportQuery } from '~/shared/highlights/export-query'
import { toJson } from '~/shared/highlights/json'
import {
  type ExportAllBook,
  type ExportExtension,
  type ExportOptions,
  exportAllFileName,
  exportFileName,
  toMarkdown,
  toMarkdownAll,
} from '~/shared/highlights/markdown'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { attachment, sessionForRequest, toSignIn } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import { getConfig } from '../config.ts'
import { type Db, getDb, isDatabaseConfigured } from '../db.ts'
import { FAILED, NOT_FOUND, pageText } from '../i18n/text-answer.ts'
import { logError } from '../redact.ts'
import { highlightsFor, resolvedHighlights } from './resolve.ts'
import { exportSources } from './sources.ts'
import { bookSummaries } from './store.ts'

const FILES: Record<ExportFormat, { ext: ExportExtension; type: string }> = {
  markdown: { ext: 'md', type: 'text/markdown; charset=utf-8' },
  csv: { ext: 'csv', type: 'text/csv; charset=utf-8' },
  json: { ext: 'json', type: 'application/json; charset=utf-8' },
}

/** CSV and JSON write one book and every book the same way, as a list. */
const WRITE_ALL: Record<ExportFormat, (books: readonly ExportAllBook[], options: ExportOptions) => string> = {
  markdown: toMarkdownAll,
  csv: toCsv,
  json: toJson,
}

/** What a citation names for each of `books`, by slug, looked up only when a citation is asked for. */
const sourcesFor = (db: Db, userId: number, books: readonly ExportAllBook[], options: ExportOptions) =>
  options.cite ? exportSources(db, userId, books) : Promise.resolve(new Map<string, CitationSource>())

export async function handleExport(request: Request, slug: string): Promise<Response> {
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!isBookSlug(slug)) return pageText(request, session, 404, NOT_FOUND)
  if (!session) return toSignIn(`/account/highlights?book=${slug}`)
  try {
    const db = getDb()
    const book = await openTextBook(db, session.userId, slug)
    if (!book) return await pageText(request, session, 404, NOT_FOUND)
    const { format, cite } = parseExportQuery(new URL(request.url).searchParams)
    const options: ExportOptions = { origin: getConfig().appOrigin, now: new Date(), cite }
    const highlights = await resolvedHighlights(db, session.userId, book)
    const found: ExportAllBook = { slug, title: book.title, author: book.author, removed: false, highlights }
    const sources = await sourcesFor(db, session.userId, [found], options)
    const exported = { ...found, source: sources.get(slug) }
    const body =
      format === 'markdown' ? toMarkdown(exported, highlights, options) : WRITE_ALL[format]([exported], options)
    const file = FILES[format]
    return attachment(body, exportFileName(slug, book.title, file.ext), file.type)
  } catch (error) {
    logError('highlights export', error)
    return await pageText(request, session, 500, FAILED)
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
    const { format, cite } = parseExportQuery(new URL(request.url).searchParams)
    const options: ExportOptions = { origin: getConfig().appOrigin, now: new Date(), cite }
    const file = FILES[format]
    const sources = await sourcesFor(db, session.userId, books, options)
    const body = WRITE_ALL[format](
      books.map((book) => ({ ...book, source: sources.get(book.slug) })),
      options,
    )
    return attachment(body, exportAllFileName(options.now, file.ext), file.type)
  } catch (error) {
    logError('highlights export all', error)
    return await pageText(request, session, 500, FAILED)
  }
}
