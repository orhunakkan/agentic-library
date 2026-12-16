import '@tanstack/react-start/server-only'
import { openingAt, pageAnchor } from '~/shared/bookmarks/bookmarks'
import { pageIndexOf } from '~/shared/highlights/page-text'
import {
  NOTE_CREATE,
  NOTES_PAGE_COLOR,
  type NoteChangeInput,
  type NoteErrorAnswer,
  type NoteErrorCode,
  type NoteLinkRequest,
  type NotePageAnswer,
  noteChange,
} from '~/shared/notes/contract'
import { MAX_NOTE_PAGES_PER_USER, MAX_NOTES_PER_USER, NOTE_REQUEST_MAX_BYTES } from '~/shared/notes/limits'
import { STRIP_MIN } from '~/shared/notes/strip'
import { isUuid } from '../../shared/uuid.ts'
import { NO_STORE, noStoreJson } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import type { Db, Pool } from '../db.ts'
import { highlightInBook } from '../highlights/resolve.ts'
import { takePace } from '../pace.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { unlinkNote } from './links.ts'
import {
  createNote,
  deleteNote,
  getNote,
  type NoteLinkTarget,
  noteRevision,
  relinkNote,
  renameNote,
  saveFirstNotePage,
  saveNotePage,
  setNotePages,
  setNotesPageColor,
} from './store.ts'

const notes = signedInEndpoints<NoteErrorCode, NoteErrorAnswer>({
  maxBytes: NOTE_REQUEST_MAX_BYTES,
  codes: {
    signedOut: 'signed_out',
    invalid: 'invalid',
    notFound: 'not_found',
    failed: 'failed',
    tooLarge: 'too_large',
  },
})
const { fail } = notes

const noteId = (id: string) => () => (isUuid(id) ? undefined : fail(404, 'not_found'))

/** Refuses a write past the reader's saves for the minute, saying when the next is allowed. */
async function overPace(db: Pool, userId: number): Promise<Response | null> {
  const retryAt = await takePace(db, 'note-save', String(userId))
  return retryAt ? fail(429, 'limited', { retryAt: retryAt.toISOString() }) : null
}

const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': NO_STORE } })

/**
 * Finds where to attach a note, as the server anchors a bookmark: a page's opening words, those of the paragraph it is
 * to show below in the text, or a copy of the reader's highlight's passage. A book the reader can't open, a highlight
 * that isn't theirs or isn't in that book, or a paragraph that doesn't open with the words the browser saw, as after a
 * re-import, is `'not_found'`; a page the book doesn't have is `'invalid'`.
 */
async function resolveLink(
  db: Db,
  userId: number,
  link: NoteLinkRequest,
): Promise<NoteLinkTarget | 'not_found' | 'invalid'> {
  const book = await openTextBook(db, userId, link.book)
  if (!book) return 'not_found'
  if ('highlight' in link) {
    const highlight = await highlightInBook(db, userId, book.ref, link.highlight)
    if (!highlight) return 'not_found'
    const { id, chapter, page, start, end, exact, prefix, suffix } = highlight
    return {
      book: book.ref,
      row: { kind: 'passage', highlightId: id, stripHeight: null, chapter, page, start, end, exact, prefix, suffix },
    }
  }
  const pages = await book.pages()
  const page = pages[pageIndexOf(pages, link.position)]
  if (!page) return 'invalid'
  const row = { kind: 'page' as const, highlightId: null, chapter: page.chapterSlug, page: page.page }
  if (!link.from) return { book: book.ref, row: { ...row, ...pageAnchor(page.text), stripHeight: null } }
  const anchor = openingAt(page.text, link.from.offset)
  if (anchor?.exact !== link.from.opening) return 'not_found'
  return { book: book.ref, row: { ...row, ...anchor, stripHeight: STRIP_MIN } }
}

export const handleNoteCreate = (request: Request) =>
  notes.serve(NOTE_CREATE, request, { log: 'note create' }, async ({ session, db, input }) => {
    const limited = await overPace(db, session.userId)
    if (limited) return limited
    const link = input.link ? await resolveLink(db, session.userId, input.link) : null
    if (link === 'not_found') return fail(404, 'not_found')
    if (link === 'invalid') return fail(400, 'invalid')
    const created = await createNote(db, session.userId, { id: input.id, title: input.title, pages: input.pages, link })
    if (created === 'limit') return fail(409, 'quota', { scope: 'notes', max: MAX_NOTES_PER_USER })
    if (created === 'page-limit') return pageQuota()
    if (created === 'taken') return fail(409, 'conflict')
    if (created === 'invalid') return fail(400, 'invalid')
    if ('linked' in created) return fail(409, 'linked', { noteId: created.linked })
    return { status: created.existed ? 200 : 201, answer: created }
  })

const pageQuota = () => fail(409, 'quota', { scope: 'pages', max: MAX_NOTE_PAGES_PER_USER })

/**
 * Makes one change to a note, or answers the refusal the store gave. A detach answers the note's revision, whether or
 * not the note was attached.
 */
async function changeNote(db: Pool, userId: number, id: string, input: NoteChangeInput) {
  if (input.kind === 'title') return renameNote(db, userId, id, input.title)
  if (input.kind === 'unlink') {
    await unlinkNote(db, userId, id)
    return noteRevision(db, userId, id)
  }
  if (input.kind === 'link') {
    const link = await resolveLink(db, userId, input.link)
    return typeof link === 'string' ? link : relinkNote(db, userId, id, link)
  }
  if (input.kind === 'pages') return setNotePages(db, userId, id, input.pages, input.revision)
  if (input.kind === 'first-page') return saveFirstNotePage(db, userId, id, input.page, input.revision)
  return saveNotePage(db, userId, id, input.pageId, input.page, input.revision)
}

export const handleNoteChange = (request: Request, id: string) =>
  notes.serve(noteChange(id), request, { log: 'note change', before: noteId(id) }, async ({ session, db, input }) => {
    const limited = await overPace(db, session.userId)
    if (limited) return limited
    const saved = await changeNote(db, session.userId, id, input)
    if (saved === 'missing' || saved === 'not_found') return fail(404, 'not_found')
    if (saved === 'conflict') return fail(409, 'conflict')
    if (saved === 'no-page' || saved === 'invalid') return fail(400, 'invalid')
    if (saved === 'page-limit') return pageQuota()
    if ('linked' in saved) return fail(409, 'linked', { noteId: saved.linked })
    return { status: 200, answer: saved }
  })

/** Every page of the note, or the first alone with `?first`, for a thumbnail. */
export const handleNoteRead = (request: Request, id: string) =>
  notes.post(request, { log: 'note read', body: 'none', before: noteId(id) }, async ({ session, db }) => {
    const first = new URL(request.url).searchParams.has('first')
    const note = await getNote(db, session.userId, id, { first })
    if (!note) return fail(404, 'not_found')
    const answer: NotePageAnswer = {
      title: note.title,
      pages: note.pages,
      revision: note.revision,
      updatedAt: note.updatedAt.toISOString(),
    }
    return noStoreJson(200, answer)
  })

export const handleNoteDelete = (request: Request, id: string) =>
  notes.post(request, { log: 'note delete', body: 'none', before: noteId(id) }, async ({ session, db }) =>
    (await deleteNote(db, session.userId, id)) ? noContent() : fail(404, 'not_found'),
  )

export const handleNotesPageColor = (request: Request) =>
  notes.post(request, { log: 'notes page colour', parse: NOTES_PAGE_COLOR.parse }, async ({ session, db, input }) => {
    await setNotesPageColor(db, session.userId, input)
    return noContent()
  })
