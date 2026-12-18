import '@tanstack/react-start/server-only'
import { seeOther, sessionForRequest, toSignIn } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { FAILED, NOT_FOUND, pageText } from '../i18n/text-answer.ts'
import { logError } from '../redact.ts'
import { getHighlight, isHighlightId } from './store.ts'
import { toView } from './view.ts'

/**
 * A highlight's own link, `/account/highlights/<id>`, which Readwise keeps as the highlight's address: it opens the
 * highlight in the reader. A highlight that can't be placed any more opens its book's highlights, where it is still
 * listed. Someone else's highlight, or one that is gone, is not found, and a visitor who is signed out signs in first.
 */
export async function handleOpen(request: Request, id: string): Promise<Response> {
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!isHighlightId(id)) return pageText(request, session, 404, NOT_FOUND)
  if (!session) return toSignIn(`/account/highlights/${id}`)
  try {
    const db = getDb()
    const row = await getHighlight(db, session.userId, id)
    if (!row) return await pageText(request, session, 404, NOT_FOUND)
    const slug = slugOf(row.book)
    const book = await openTextBook(db, session.userId, slug)
    const { place } = toView(row, book ? await book.pages() : null)
    return seeOther(place ? place.href : `/account/highlights?book=${slug}`)
  } catch (error) {
    logError('highlight link', error)
    return await pageText(request, session, 500, FAILED)
  }
}
