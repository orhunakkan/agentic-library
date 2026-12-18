import '@tanstack/react-start/server-only'
import { notFound, redirect } from '@tanstack/react-router'
import { isBookSlug } from '~/shared/content/book-slug'
import { providerOf } from '~/shared/lib/ai-models'
import { isObject } from '~/shared/lib/json-shape'
import { matchesQuery } from '~/shared/lib/search'
import type { NewNoteState, NoteEditorState, NoteLinkView, NotesListState } from '~/shared/notes/contract'
import { loginHref, sessionForRequest } from '../auth.ts'
import { labelsFor, openTextBook } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import { type Db, getDb } from '../db.ts'
import { getAiModel } from '../users.ts'
import { getLink, linkedBooks } from './links.ts'
import { noteTexts, pageTexts, pageTextView } from './page-texts.ts'
import { toNoteLinkView } from './read-links.ts'
import { getNote, getNotesPageColor, listNotes, type NoteSummary } from './store.ts'

/**
 * Where the reader's note is attached, found in its book's pages as they are now, or null when it isn't attached. A
 * book that can't be opened any more leaves the place missing, under the title the library lists it by.
 */
export async function linkOf(db: Db, userId: number, note: NoteSummary): Promise<NoteLinkView | null> {
  const link = await getLink(db, userId, note.id)
  if (!link) return null
  const slug = slugOf(link.book)
  const book = await openTextBook(db, userId, slug)
  if (book) return toNoteLinkView(link, note, { slug, title: book.title }, await book.pages())
  const label = (await labelsFor(db, userId, [link.book])).get(slug)
  return toNoteLinkView(link, note, { slug, title: label?.title ?? slug }, [])
}

/** A stored note for the editor, with the page colour the account draws notes on. */
export async function noteEditorState(request: Request, id: string): Promise<NoteEditorState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  const db = getDb()
  const [note, pageColor, aiModel] = await Promise.all([
    getNote(db, session.userId, id),
    getNotesPageColor(db, session.userId),
    getAiModel(db, session.userId),
  ])
  if (!note) return { kind: 'not_found' }
  const [link, texts] = await Promise.all([linkOf(db, session.userId, note), pageTexts(db, session.userId, id)])
  return {
    kind: 'note',
    pageColor,
    aiProvider: providerOf(aiModel),
    note: {
      id: note.id,
      title: note.title,
      pages: note.pages,
      revision: note.revision,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
      link,
      texts: texts.map(pageTextView),
    },
  }
}

/**
 * A blank page for a new note, in the account's page colour, with the title of the book it is to be attached to; none
 * when the reader can't open that book. Nothing is stored until its first stroke.
 */
export async function newNoteState(request: Request, slug: string | null = null): Promise<NewNoteState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  const db = getDb()
  const [pageColor, book, aiModel] = await Promise.all([
    getNotesPageColor(db, session.userId),
    slug === null ? null : openTextBook(db, session.userId, slug),
    getAiModel(db, session.userId),
  ])
  return {
    kind: 'new',
    pageColor,
    book: book && { slug: book.slug, title: book.title },
    aiProvider: providerOf(aiModel),
  }
}

/** The editor's loader: a stored note, or a redirect to sign in, or not found for one that isn't the reader's. */
export async function loadNoteEditor(
  request: Request,
  id: string,
): Promise<Extract<NoteEditorState, { kind: 'note' }>> {
  const state = await noteEditorState(request, id)
  if (state.kind === 'signed_out') throw redirect({ href: loginHref(`/account/notes/${id}`) })
  if (state.kind === 'not_found') throw notFound()
  return state
}

/** The new note page's loader: the account's page colour, or a redirect to sign in. */
export async function loadNewNote(
  request: Request,
  slug: string | null = null,
): Promise<Extract<NewNoteState, { kind: 'new' }>> {
  const state = await newNoteState(request, slug)
  if (state.kind === 'signed_out') throw redirect({ href: loginHref('/account/notes/new') })
  return state
}

/** The editor loader's input as sent over RPC: the note id, or an empty id (which no note has) for anything else. */
export const noteIdInput = (data: unknown): { id: string } => ({
  id: isObject(data) && typeof data.id === 'string' ? data.id : '',
})

/** The new note loader's input as sent over RPC: the slug of the book to attach the note to, or null. */
export const newNoteInput = (data: unknown): { book: string | null } => ({
  book: isObject(data) && isBookSlug(data.book) ? data.book : null,
})

/**
 * The list's loader: the reader's notes, newest-updated first, and their page colour, or a redirect to sign in. With
 * `query`, only the notes whose title or text read from their handwriting holds every word, folded as the library search
 * folds them; the texts are read only then. `total` counts every note either way.
 */
export async function loadNotesList(request: Request, query: string | null = null): Promise<NotesListState> {
  const session = await sessionForRequest(request)
  if (!session) throw redirect({ href: loginHref('/account/notes') })
  const db = getDb()
  const [all, pageColor, books, texts] = await Promise.all([
    listNotes(db, session.userId),
    getNotesPageColor(db, session.userId),
    linkedBooks(db, session.userId),
    query === null ? null : noteTexts(db, session.userId),
  ])
  const notes =
    query === null || texts === null
      ? all
      : all.filter((note) => matchesQuery(query, [note.title ?? '', ...(texts.get(note.id) ?? [])]))
  const labels = await labelsFor(db, session.userId, [...books.values()])
  const bookOf = (noteId: string) => {
    const ref = books.get(noteId)
    const slug = ref && slugOf(ref)
    const label = slug === undefined ? undefined : labels.get(slug)
    return slug !== undefined && label ? { slug, title: label.title } : null
  }
  return {
    kind: 'list',
    pageColor,
    q: query,
    total: all.length,
    notes: notes.map((note) => ({
      id: note.id,
      title: note.title,
      revision: note.revision,
      pageCount: note.pageCount,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
      book: bookOf(note.id),
    })),
  }
}
