import '@tanstack/react-start/server-only'
import { resolveBookmark } from '~/shared/bookmarks/bookmarks'
import { resolve } from '~/shared/highlights/anchor'
import type { BookPage } from '~/shared/highlights/page-text'
import type { NoteLinkView } from '~/shared/notes/contract'
import { bookmarkPlace } from '../bookmarks/view.ts'
import { openTextBook } from '../books/book.ts'
import { signedInRead } from '../signed-in.ts'
import { listLinksForBook, type NoteLinkRow } from './links.ts'
import { listNotes, type NoteSummary } from './store.ts'

export type BookNoteLinksState =
  | { state: 'signed_out' }
  | { state: 'not_found' }
  | { state: 'unavailable' }
  | { state: 'ready'; links: NoteLinkView[] }

/**
 * An attached note as the reader shows it, found again in the book's `pages` as they are now: a page by its opening
 * words, as a bookmark is, and a passage as a highlight is. With no pages (a book that can't be opened), it is missing.
 */
export function toNoteLinkView(
  row: NoteLinkRow,
  note: Pick<NoteSummary, 'title' | 'revision' | 'createdAt' | 'updatedAt'>,
  book: { slug: string; title: string },
  pages: readonly BookPage[],
): NoteLinkView {
  const found = row.kind === 'page' ? resolveBookmark(row, pages) : resolve(row, pages)
  const page = found.status === 'missing' ? undefined : pages[found.pageIndex]
  return {
    noteId: row.noteId,
    title: note.title,
    revision: note.revision,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    book,
    kind: row.kind,
    highlightId: row.highlightId,
    passage: row.exact.replace(/\s+/g, ' ').trim(),
    status: page && found.status !== 'missing' ? found.status : 'missing',
    place: page && found.status !== 'missing' ? bookmarkPlace(page, found.pageIndex) : null,
  }
}

/** Puts links in reading order, those found nowhere last; links on one page keep the order they were made in. */
const inReadingOrder = (links: NoteLinkView[]): NoteLinkView[] =>
  links.sort((a, b) => {
    if (a.place && b.place) return a.place.position - b.place.position
    if (a.place || b.place) return a.place ? -1 : 1
    return 0
  })

/** The reader's notes attached to the book they are reading, in reading order, for the reader's Notes panel. */
export const bookNoteLinksState = (request: Request, slug: string): Promise<BookNoteLinksState> =>
  signedInRead(request, 'book note links', async ({ session, db }): Promise<BookNoteLinksState> => {
    const book = await openTextBook(db, session.userId, slug)
    if (!book) return { state: 'not_found' }
    const [rows, pages, notes] = await Promise.all([
      listLinksForBook(db, session.userId, book.ref),
      book.pages(),
      listNotes(db, session.userId),
    ])
    const byId = new Map(notes.map((note) => [note.id, note]))
    const label = { slug: book.slug, title: book.title }
    const links = rows.flatMap((row) => {
      const note = byId.get(row.noteId)
      return note ? [toNoteLinkView(row, note, label, pages)] : []
    })
    return { state: 'ready', links: inReadingOrder(links) }
  })
