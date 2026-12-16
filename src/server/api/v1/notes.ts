import '@tanstack/react-start/server-only'
import type { ApiNote, ApiNoteDetail, ApiPage } from '../../../shared/api/v1.ts'
import { templateOf } from '../../../shared/notes/templates.ts'
import type { Db } from '../../db.ts'
import { getNote, listNotes, type NoteSummary } from '../../notes/store.ts'
import { absolute, apiRead, fail } from './gate.ts'

export const toApiNote = (note: NoteSummary): ApiNote => ({
  id: note.id,
  title: note.title,
  revision: note.revision,
  pageCount: note.pageCount,
  createdAt: note.createdAt.toISOString(),
  updatedAt: note.updatedAt.toISOString(),
  url: absolute(`/account/notes/${note.id}`),
})

/** The reader's handwritten notes, newest change first, without their pages. Not paged: a reader has at most 1,000. */
export async function notesData(db: Db, userId: number): Promise<ApiPage<ApiNote>> {
  return { items: (await listNotes(db, userId)).map(toApiNote), next: null }
}

/** One note with every page in order, or null when it isn't the reader's or isn't there. */
export async function noteData(db: Db, userId: number, id: string): Promise<ApiNoteDetail | null> {
  const note = await getNote(db, userId, id)
  return note && { ...toApiNote(note), pages: note.pages.map(({ page }) => ({ ...page, template: templateOf(page) })) }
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
