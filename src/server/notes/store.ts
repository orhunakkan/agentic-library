import '@tanstack/react-start/server-only'
import type { NotePage } from '~/shared/notes/format'
import { MAX_NOTES_PER_USER } from '~/shared/notes/limits'
import type { PageColorChoice } from '~/shared/notes/palette'
import { isUuid } from '../../shared/uuid.ts'
import type { Db, Pool } from '../db.ts'

/** A note as the list shows it: everything but its page. */
export interface NoteSummary {
  id: string
  title: string | null
  revision: number
  createdAt: Date
  updatedAt: Date
}

export interface NoteRow extends NoteSummary {
  page: NotePage
}

interface RawNote {
  id: string
  title: string | null
  revision: number
  created_at: Date
  updated_at: Date
  page?: NotePage
}

const summaryOf = (raw: RawNote): NoteSummary => ({
  id: raw.id,
  title: raw.title,
  revision: raw.revision,
  createdAt: raw.created_at,
  updatedAt: raw.updated_at,
})

/** Saved pages are checked by the shared parser before they are stored, so a stored page is read as one. */
const pageJson = (db: Db, page: NotePage) => db.json(page as never)

export interface NewNote {
  /** The id the client chose, or null for the database to choose one. */
  id: string | null
  title: string | null
  page: NotePage
}

export type CreateResult = { id: string; revision: number; existed: boolean } | 'limit' | 'taken'

/**
 * Makes a note at revision 1, or refuses it when the account already has its 1,000, counted under the user-row lock.
 * A create sent again with the same id answers the note it made the first time (`existed`); an id another account's
 * note has is `'taken'`.
 */
export function createNote(pool: Pool, userId: number, note: NewNote): Promise<CreateResult> {
  return pool.begin(async (tx): Promise<CreateResult> => {
    await tx`select id from users where id = ${userId} for update`
    if (note.id !== null) {
      const [made] = await tx<{ user_id: string; revision: number }[]>`
        select user_id, revision from notes where id = ${note.id}`
      if (made)
        return Number(made.user_id) === userId ? { id: note.id, revision: made.revision, existed: true } : 'taken'
    }
    const [created] = await tx<{ id: string; revision: number }[]>`
      insert into notes (id, user_id, title, page)
      select coalesce(${note.id}::uuid, gen_random_uuid()), ${userId}, ${note.title}, ${pageJson(tx, note.page)}
      where (select count(*) from notes where user_id = ${userId}) < ${MAX_NOTES_PER_USER}
      returning id, revision`
    return created ? { ...created, existed: false } : 'limit'
  })
}

export async function getNote(db: Db, userId: number, id: string): Promise<NoteRow | null> {
  if (!isUuid(id)) return null
  const [raw] = await db<(RawNote & { page: NotePage })[]>`
    select id, title, page, revision, created_at, updated_at from notes where id = ${id} and user_id = ${userId}`
  return raw ? { ...summaryOf(raw), page: raw.page } : null
}

/** The account's notes, newest-updated first, without their pages. */
export async function listNotes(db: Db, userId: number): Promise<NoteSummary[]> {
  const rows = await db<RawNote[]>`
    select id, title, revision, created_at, updated_at from notes
    where user_id = ${userId}
    order by updated_at desc, id`
  return rows.map(summaryOf)
}

/**
 * Stores a page saved on `baseRevision`, and answers the new revision. A note saved since (in another tab or on
 * another device) is a `'conflict'`, and nothing changes.
 */
export async function saveNotePage(
  db: Db,
  userId: number,
  id: string,
  page: NotePage,
  baseRevision: number,
): Promise<{ revision: number } | 'conflict' | 'missing'> {
  if (!isUuid(id)) return 'missing'
  const [saved] = await db<{ revision: number }[]>`
    update notes set page = ${pageJson(db, page)}, revision = revision + 1, updated_at = now()
    where id = ${id} and user_id = ${userId} and revision = ${baseRevision}
    returning revision`
  if (saved) return saved
  const [exists] = await db`select 1 from notes where id = ${id} and user_id = ${userId}`
  return exists ? 'conflict' : 'missing'
}

/** Renames a note, or clears its title with null. The revision counts page saves, so a rename leaves it as it is. */
export async function renameNote(
  db: Db,
  userId: number,
  id: string,
  title: string | null,
): Promise<{ revision: number } | 'missing'> {
  if (!isUuid(id)) return 'missing'
  const [renamed] = await db<{ revision: number }[]>`
    update notes set title = ${title}, updated_at = now()
    where id = ${id} and user_id = ${userId}
    returning revision`
  return renamed ?? 'missing'
}

export async function deleteNote(db: Db, userId: number, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const result = await db`delete from notes where id = ${id} and user_id = ${userId}`
  return result.count > 0
}

/** The page colour the account's notes are drawn on: Auto (stored as null), Light or Dark. */
export async function getNotesPageColor(db: Db, userId: number): Promise<PageColorChoice> {
  const [row] = await db<{ notes_page_color: string | null }[]>`
    select notes_page_color from users where id = ${userId}`
  const stored = row?.notes_page_color
  return stored === 'light' || stored === 'dark' ? stored : 'auto'
}

export async function setNotesPageColor(db: Db, userId: number, choice: PageColorChoice): Promise<void> {
  await db`update users set notes_page_color = ${choice === 'auto' ? null : choice} where id = ${userId}`
}
