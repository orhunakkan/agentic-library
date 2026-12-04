import '@tanstack/react-start/server-only'
import { notFound, redirect } from '@tanstack/react-router'
import { isObject } from '~/shared/lib/json-shape'
import type { NewNoteState, NoteEditorState, NoteLinkView, NotesListState } from '~/shared/notes/contract'
import { loginHref, sessionForRequest } from '../auth.ts'
import { labelsFor, openTextBook } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import { type Db, getDb } from '../db.ts'
import { getLink } from './links.ts'
import { toNoteLinkView } from './read-links.ts'
import { getNote, getNotesPageColor, listNotes, type NoteSummary } from './store.ts'

/**
 * Where the reader's note is attached, found in its book's pages as they are now, or null when it isn't attached. A
 * book that can't be opened any more leaves the place missing, under the title the library lists it by.
 */
async function linkOf(db: Db, userId: number, note: NoteSummary): Promise<NoteLinkView | null> {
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
  const [note, pageColor] = await Promise.all([getNote(db, session.userId, id), getNotesPageColor(db, session.userId)])
  if (!note) return { kind: 'not_found' }
  const link = await linkOf(db, session.userId, note)
  return {
    kind: 'note',
    pageColor,
    note: {
      id: note.id,
      title: note.title,
      pages: note.pages,
      revision: note.revision,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
      link,
    },
  }
}

/** A blank page for a new note, in the account's page colour. Nothing is stored until its first stroke. */
export async function newNoteState(request: Request): Promise<NewNoteState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  return { kind: 'new', pageColor: await getNotesPageColor(getDb(), session.userId) }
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
export async function loadNewNote(request: Request): Promise<Extract<NewNoteState, { kind: 'new' }>> {
  const state = await newNoteState(request)
  if (state.kind === 'signed_out') throw redirect({ href: loginHref('/account/notes/new') })
  return state
}

/** The editor loader's input as sent over RPC: the note id, or an empty id (which no note has) for anything else. */
export const noteIdInput = (data: unknown): { id: string } => ({
  id: isObject(data) && typeof data.id === 'string' ? data.id : '',
})

/** The list's loader: the reader's notes, newest-updated first, and their page colour, or a redirect to sign in. */
export async function loadNotesList(request: Request): Promise<NotesListState> {
  const session = await sessionForRequest(request)
  if (!session) throw redirect({ href: loginHref('/account/notes') })
  const db = getDb()
  const [notes, pageColor] = await Promise.all([listNotes(db, session.userId), getNotesPageColor(db, session.userId)])
  return {
    kind: 'list',
    pageColor,
    notes: notes.map((note) => ({
      id: note.id,
      title: note.title,
      revision: note.revision,
      pageCount: note.pageCount,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
    })),
  }
}
