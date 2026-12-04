import '@tanstack/react-start/server-only'
import type { ApiNote, ApiNoteDetail, ApiPage } from '../../../shared/api/v1.ts'
import type { Db } from '../../db.ts'
import { getNote, listNotes, type NoteSummary } from '../../notes/store.ts'
import { absolute, apiRead, fail } from './gate.ts'

const toApiNote = (note: NoteSummary): ApiNote => ({
  id: note.id,
  title: note.title,
  revision: note.revision,
  createdAt: note.createdAt.toISOString(),
  updatedAt: note.updatedAt.toISOString(),
  url: absolute(`/account/notes/${note.id}`),
})

/** The reader's handwritten notes, newest change first, without their pages. Not paged: a reader has at most 1,000. */
export async function notesData(db: Db, userId: number): Promise<ApiPage<ApiNote>> {
  return { items: (await listNotes(db, userId)).map(toApiNote), next: null }
}

/**
 * One note with its pages in order, or null when it isn't the reader's or isn't there. A note has one page until
 * "Several pages per note" (#51) lands, so the list holds that page alone.
 */
export async function noteData(db: Db, userId: number, id: string): Promise<ApiNoteDetail | null> {
  const note = await getNote(db, userId, id)
  return note && { ...toApiNote(note), pages: note.pages.slice(0, 1).map((stored) => stored.page) }
}

export const handleNotes = (request: Request) =>
  apiRead(request, 'api notes', async ({ session, db, url }) =>
    url.search === '' ? notesData(db, session.userId) : fail(400, 'invalid'),
  )

export const handleNote = (request: Request, id: string) =>
  apiRead(request, 'api note', async ({ session, db }) => {
    const note = await noteData(db, session.userId, id)
    return note ?? fail(404, 'not_found')
  })
