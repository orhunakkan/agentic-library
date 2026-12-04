import '@tanstack/react-start/server-only'
import {
  NOTE_CREATE,
  NOTES_PAGE_COLOR,
  type NoteChangeInput,
  type NoteErrorAnswer,
  type NoteErrorCode,
  type NotePageAnswer,
  noteChange,
} from '~/shared/notes/contract'
import { MAX_NOTE_PAGES_PER_USER, MAX_NOTES_PER_USER, NOTE_REQUEST_MAX_BYTES } from '~/shared/notes/limits'
import { isUuid } from '../../shared/uuid.ts'
import { NO_STORE, noStoreJson } from '../auth.ts'
import type { Pool } from '../db.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { takeSave } from './pacing.ts'
import {
  createNote,
  deleteNote,
  getNote,
  renameNote,
  saveFirstNotePage,
  saveNotePage,
  setNotePages,
  setNotesPageColor,
} from './store.ts'

type PagesChange = Exclude<NoteChangeInput, { kind: 'title' }>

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
    const created = await createNote(db, session.userId, input)
    if (created === 'limit') return fail(409, 'quota', { scope: 'notes', max: MAX_NOTES_PER_USER })
    if (created === 'page-limit') return pageQuota()
    if (created === 'taken') return fail(409, 'conflict')
    if (created === 'invalid') return fail(400, 'invalid')
    if ('linked' in created) return fail(409, 'conflict')
    return { status: created.existed ? 200 : 201, answer: created }
  })

const pageQuota = () => fail(409, 'quota', { scope: 'pages', max: MAX_NOTE_PAGES_PER_USER })

/** Makes one change to a note's pages, or answers the refusal the store gave. */
async function changePages(db: Pool, userId: number, id: string, input: PagesChange) {
  if (input.kind === 'pages') return setNotePages(db, userId, id, input.pages, input.revision)
  if (input.kind === 'first-page') return saveFirstNotePage(db, userId, id, input.page, input.revision)
  return saveNotePage(db, userId, id, input.pageId, input.page, input.revision)
}

export const handleNoteChange = (request: Request, id: string) =>
  notes.serve(noteChange(id), request, { log: 'note change', before: noteId(id) }, async ({ session, db, input }) => {
    const limited = overPace(session.userId)
    if (limited) return limited
    const saved =
      input.kind === 'title'
        ? await renameNote(db, session.userId, id, input.title)
        : await changePages(db, session.userId, id, input)
    if (saved === 'missing') return fail(404, 'not_found')
    if (saved === 'conflict') return fail(409, 'conflict')
    if (saved === 'no-page' || saved === 'invalid') return fail(400, 'invalid')
    if (saved === 'page-limit') return pageQuota()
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
