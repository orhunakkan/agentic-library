import '@tanstack/react-start/server-only'
import {
  NOTE_CREATE,
  NOTES_PAGE_COLOR,
  type NoteErrorAnswer,
  type NoteErrorCode,
  type NotePageAnswer,
  noteChange,
} from '~/shared/notes/contract'
import { EMPTY_PAGE } from '~/shared/notes/format'
import { MAX_NOTE_PAGES_PER_USER, MAX_NOTES_PER_USER, NOTE_REQUEST_MAX_BYTES } from '~/shared/notes/limits'
import { isUuid } from '../../shared/uuid.ts'
import { NO_STORE, noStoreJson } from '../auth.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { takeSave } from './pacing.ts'
import {
  createNote,
  deleteNote,
  firstNotePageId,
  getNote,
  renameNote,
  saveNotePage,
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
function overPace(userId: number): Response | null {
  const retryAt = takeSave(userId)
  return retryAt ? fail(429, 'limited', { retryAt: retryAt.toISOString() }) : null
}

const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': NO_STORE } })

export const handleNoteCreate = (request: Request) =>
  notes.serve(NOTE_CREATE, request, { log: 'note create' }, async ({ session, db, input }) => {
    const limited = overPace(session.userId)
    if (limited) return limited
    const page = { id: crypto.randomUUID(), page: input.page }
    const created = await createNote(db, session.userId, { id: input.id, title: input.title, pages: [page] })
    if (created === 'limit') return fail(409, 'quota', { max: MAX_NOTES_PER_USER })
    if (created === 'page-limit') return fail(409, 'quota', { max: MAX_NOTE_PAGES_PER_USER })
    if (created === 'taken') return fail(409, 'conflict')
    if (created === 'invalid') return fail(400, 'invalid')
    return { status: created.existed ? 200 : 201, answer: created }
  })

export const handleNoteChange = (request: Request, id: string) =>
  notes.serve(noteChange(id), request, { log: 'note change', before: noteId(id) }, async ({ session, db, input }) => {
    const limited = overPace(session.userId)
    if (limited) return limited
    if (input.kind === 'title') {
      const renamed = await renameNote(db, session.userId, id, input.title)
      return renamed === 'missing' ? fail(404, 'not_found') : { status: 200, answer: renamed }
    }
    const pageId = await firstNotePageId(db, session.userId, id)
    if (!pageId) return fail(404, 'not_found')
    const saved = await saveNotePage(db, session.userId, id, pageId, input.page, input.revision)
    if (saved === 'missing') return fail(404, 'not_found')
    if (saved === 'conflict') return fail(409, 'conflict')
    if (saved === 'no-page') return fail(400, 'invalid')
    return { status: 200, answer: saved }
  })

export const handleNoteRead = (request: Request, id: string) =>
  notes.post(request, { log: 'note read', body: 'none', before: noteId(id) }, async ({ session, db }) => {
    const note = await getNote(db, session.userId, id)
    if (!note) return fail(404, 'not_found')
    const answer: NotePageAnswer = {
      title: note.title,
      page: note.pages[0]?.page ?? EMPTY_PAGE,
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
