import '@tanstack/react-start/server-only'
import { resolveBookmark } from '~/shared/bookmarks/bookmarks'
import { resolve } from '~/shared/highlights/anchor'
import type { BookPage } from '~/shared/highlights/page-text'
import type { NoteLinkView } from '~/shared/notes/contract'
import type { PageColorChoice } from '~/shared/notes/palette'
import { bookmarkPlace } from '../bookmarks/view.ts'
import { openTextBook } from '../books/book.ts'
import { signedInRead } from '../signed-in.ts'
import { listLinksForBook, type NoteLinkRow } from './links.ts'
import { firstPageTexts } from './page-texts.ts'
import { getNotesPageColor, type NoteSummary, noteNames } from './store.ts'

export type BookNoteLinksState =
  | { state: 'signed_out' }
  | { state: 'not_found' }
  | { state: 'unavailable' }
  /** `pageColor` is the page colour the account's notes are drawn on, as those shown in the text are. */
  | { state: 'ready'; links: NoteLinkView[]; pageColor: PageColorChoice }

/**
 * An attached note as the reader shows it, found again in the book's `pages` as they are now: a page by its opening
 * words, as a bookmark is, and a passage as a highlight is. With no pages (a book that can't be opened), it is missing.
 * `text` is what AI read on its first page, for a note shown in the book's text.
 */
export function toNoteLinkView(
  row: NoteLinkRow,
  note: Pick<NoteSummary, 'title' | 'revision' | 'createdAt' | 'updatedAt'>,
  book: { slug: string; title: string },
  pages: readonly BookPage[],
  text: string | null = null,
): NoteLinkView {
  const found = row.kind === 'page' ? resolveBookmark(row, pages) : resolve(row, pages)
  const page = found.status === 'missing' ? undefined : pages[found.pageIndex]
  const shown = page && found.status !== 'missing' ? { page, ...found } : null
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
    status: shown?.status ?? 'missing',
    place: shown && bookmarkPlace(shown.page, shown.pageIndex),
    strip: shown && row.stripHeight !== null ? { start: shown.start, height: row.stripHeight, text } : null,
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
    const [rows, pages, pageColor] = await Promise.all([
      listLinksForBook(db, session.userId, book.ref),
      book.pages(),
      getNotesPageColor(db, session.userId),
    ])
    const idsOf = (links: readonly NoteLinkRow[]) => links.map((link) => link.noteId)
    const [byId, texts] = await Promise.all([
      noteNames(db, session.userId, idsOf(rows)),
      firstPageTexts(db, session.userId, idsOf(rows.filter((row) => row.stripHeight !== null))),
    ])
    const label = { slug: book.slug, title: book.title }
    const links = rows.flatMap((row) => {
      const note = byId.get(row.noteId)
      return note ? [toNoteLinkView(row, note, label, pages, texts.get(row.noteId))] : []
    })
    return { state: 'ready', links: inReadingOrder(links), pageColor }
  })
