import '@tanstack/react-start/server-only'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { attachment, sessionForRequest, toSignIn } from '../auth.ts'
import { labelRows, openTextBook } from '../books/book.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { FAILED, NOT_FOUND, pageText } from '../i18n/text-answer.ts'
import { logError } from '../redact.ts'
import { type AnkiBook, toAnkiText } from './anki.ts'
import { bookCards, cardBooks } from './store.ts'

const TEXT = 'text/plain; charset=utf-8'
const PAGE = '/account/flashcards'

const isoDate = (date: Date) => date.toISOString().slice(0, 10)

/** One book's cards as an Anki import file, `folio-flashcards-<slug>.txt`. */
export async function handleAnkiExport(request: Request, slug: string): Promise<Response> {
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!isBookSlug(slug)) return pageText(request, session, 404, NOT_FOUND)
  if (!session) return toSignIn(`${PAGE}?book=${slug}`)
  try {
    const db = getDb()
    const book = await openTextBook(db, session.userId, slug)
    if (!book) return await pageText(request, session, 404, NOT_FOUND)
    const cards = await bookCards(db, session.userId, book.ref)
    return attachment(toAnkiText([{ title: book.title, cards }]), `folio-flashcards-${slug}.txt`, TEXT)
  } catch (error) {
    logError('flashcards export', error)
    return await pageText(request, session, 500, FAILED)
  }
}

/** Every book's cards in one Anki import file, a deck per book, `folio-flashcards-<date>.txt`. */
export async function handleAnkiExportAll(request: Request): Promise<Response> {
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!session) return toSignIn(PAGE)
  try {
    const db = getDb()
    const now = new Date()
    const labelled = await labelRows(db, session.userId, await cardBooks(db, session.userId, now), (b) => b.book)
    const books: AnkiBook[] = []
    for (const { row, label } of labelled) {
      books.push({ title: label.title, cards: await bookCards(db, session.userId, row.book) })
    }
    return attachment(toAnkiText(books), `folio-flashcards-${isoDate(now)}.txt`, TEXT)
  } catch (error) {
    logError('flashcards export all', error)
    return await pageText(request, session, 500, FAILED)
  }
}
