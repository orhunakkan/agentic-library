import '@tanstack/react-start/server-only'
import { EMPTY_PAGE, type NotePage } from '~/shared/notes/format'
import { MAX_NOTE_PAGES_PER_USER, MAX_NOTES_PER_USER, MAX_PAGES_PER_NOTE } from '~/shared/notes/limits'
import type { PageColorChoice } from '~/shared/notes/palette'
import { isUuid } from '../../shared/uuid.ts'
import type { BookRef } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { linkNote, type NewNoteLink, noteOfHighlight, refreshStrip, unlinkNote } from './links.ts'

/** A note as the list shows it: everything but its pages. */
export interface NoteSummary {
  id: string
  title: string | null
  /** Counts saves of any of the note's pages and changes to its page list. A rename leaves it as it is. */
  revision: number
  pageCount: number
  createdAt: Date
  updatedAt: Date
}

/** One page of a note, by the id it keeps however the pages move. */
export interface StoredNotePage {
  id: string
  page: NotePage
}

export interface NoteRow extends NoteSummary {
  /** In position order, the first page first. */
  pages: StoredNotePage[]
}

interface RawNote {
  id: string
  title: string | null
  revision: number
  page_count: number
  created_at: Date
  updated_at: Date
}

const summaryOf = (raw: RawNote): NoteSummary => ({
  id: raw.id,
  title: raw.title,
  revision: raw.revision,
  pageCount: raw.page_count,
  createdAt: raw.created_at,
  updatedAt: raw.updated_at,
})

/** Saved pages are checked by the shared parser before they are stored, so a stored page is read as one. */
const pageJson = (db: Db, page: NotePage) => db.json(page as never)

/** How many pages the account's notes hold in all. Count it under the user-row lock, as the 2,000 cap is. */
async function accountPageCount(db: Db, userId: number): Promise<number> {
  const [{ pages = 0 } = {}] = await db<{ pages: number }[]>`
    select count(*)::int as pages from note_pages p join notes n on n.id = p.note_id where n.user_id = ${userId}`
  return pages
}

/** Where in a book to attach a note. */
export interface NoteLinkTarget {
  book: BookRef
  row: NewNoteLink
}

export interface NewNote {
  /** The id the client chose, or null for the database to choose one. */
  id: string | null
  title: string | null
  /** In order, each with the id the client chose for it. */
  pages: StoredNotePage[]
  /** Where in a book to attach the note, stored with it or not at all. */
  link?: NoteLinkTarget | null
}

export type CreateResult =
  | { id: string; revision: number; existed: boolean }
  /** The highlight to attach to has a note already: this one. */
  | { linked: string }
  | 'limit'
  | 'page-limit'
  | 'taken'
  | 'invalid'

/** Thrown inside a transaction that attaches a note, to roll it back when its highlight has a note already. */
class HighlightHasNote extends Error {
  constructor(readonly noteId: string) {
    super('the highlight has a note already')
  }
}

/** Runs a transaction that attaches a note, answering the note its highlight has already as `linked`. */
async function orLinked<T>(transaction: Promise<T>): Promise<T | { linked: string }> {
  try {
    return await transaction
  } catch (error) {
    if (error instanceof HighlightHasNote) return { linked: error.noteId }
    throw error
  }
}

/** Attaches a note with no link inside `tx`, or throws to roll it back when its highlight has another note. */
async function attachNote(tx: Db, userId: number, noteId: string, { book, row }: NoteLinkTarget): Promise<void> {
  if ((await linkNote(tx, userId, noteId, book, row)) === 'ok') return
  /** Only a highlight's unique link refuses one, so the highlight is named and has its note. */
  const holder = row.highlightId && (await noteOfHighlight(tx, userId, row.highlightId))
  if (!holder) throw new Error('a note link was refused with no note on its highlight')
  throw new HighlightHasNote(holder)
}

/**
 * Makes a note and its pages at revision 1, attached where `link` says, or refuses it when the account already has its
 * 1,000 notes (`'limit'`) or the pages would take it past 2,000 (`'page-limit'`), both counted under the user-row lock.
 * A create sent again with the same id answers the note it made the first time (`existed`); an id another account's
 * note has is `'taken'`, and a page id another note has is `'invalid'`. A link to a highlight that has a note already
 * answers that note (`linked`), and stores nothing.
 */
export function createNote(pool: Pool, userId: number, note: NewNote): Promise<CreateResult> {
  const transaction = pool.begin(async (tx): Promise<CreateResult> => {
    await tx`select id from users where id = ${userId} for update`
    if (note.id !== null) {
      const [made] = await tx<{ user_id: string; revision: number }[]>`
        select user_id, revision from notes where id = ${note.id}`
      if (made)
        return Number(made.user_id) === userId ? { id: note.id, revision: made.revision, existed: true } : 'taken'
    }
    const [{ notes = 0 } = {}] = await tx<{ notes: number }[]>`
      select count(*)::int as notes from notes where user_id = ${userId}`
    if (notes >= MAX_NOTES_PER_USER) return 'limit'
    if ((await accountPageCount(tx, userId)) + note.pages.length > MAX_NOTE_PAGES_PER_USER) return 'page-limit'
    const ids = note.pages.map((page) => page.id)
    if ((await tx`select 1 from note_pages where id = any(${ids}::uuid[])`).count > 0) return 'invalid'
    const [created] = await tx<{ id: string; revision: number }[]>`
      insert into notes (id, user_id, title)
      values (coalesce(${note.id}::uuid, gen_random_uuid()), ${userId}, ${note.title})
      returning id, revision`
    if (!created) throw new Error('insert returned no row')
    await tx`
      insert into note_pages (id, note_id, position, page)
      select (entry ->> 'id')::uuid, ${created.id}, (place - 1)::int, entry -> 'page'
      from jsonb_array_elements(${tx.json(note.pages as never)}) with ordinality as sent (entry, place)`
    if (note.link) await attachNote(tx, userId, created.id, note.link)
    return { ...created, existed: false }
  })
  return orLinked(transaction)
}

/**
 * Attaches the reader's note where `link` says, taking it from where it was attached, and answers its revision, which
 * stays. `'missing'` when the note isn't theirs; a highlight that has another note answers that note (`linked`), and
 * nothing changes. The user's row is locked first, as every change to several notes locks it, so two notes moving to
 * each other's highlights wait instead of locking each other out.
 */
export async function relinkNote(
  pool: Pool,
  userId: number,
  noteId: string,
  link: NoteLinkTarget,
): Promise<{ revision: number } | { linked: string } | 'missing'> {
  if (!isUuid(noteId)) return 'missing'
  const transaction = pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    const [note] = await tx<{ revision: number }[]>`
      select revision from notes where id = ${noteId} and user_id = ${userId} for update`
    if (!note) return 'missing' as const
    await unlinkNote(tx, userId, noteId)
    await attachNote(tx, userId, noteId, link)
    return { revision: note.revision }
  })
  return orLinked(transaction)
}

/**
 * A note with its pages in order, or with its first page alone (`first`), as a thumbnail draws it. Its `pageCount`
 * counts every page either way.
 */
export async function getNote(
  db: Db,
  userId: number,
  id: string,
  { first = false }: { first?: boolean } = {},
): Promise<NoteRow | null> {
  if (!isUuid(id)) return null
  const [raw] = await db<(RawNote & { pages: StoredNotePage[] })[]>`
    select n.id, n.title, n.revision, n.created_at, n.updated_at,
      (select count(*)::int from note_pages p where p.note_id = n.id) as page_count,
      coalesce(
        (select json_agg(json_build_object('id', p.id, 'page', p.page) order by p.position)
         from (select id, page, position from note_pages where note_id = n.id order by position limit ${first ? 1 : null}) p),
        '[]'
      ) as pages
    from notes n where n.id = ${id} and n.user_id = ${userId}`
  return raw ? { ...summaryOf(raw), pages: raw.pages } : null
}

/** The account's notes, newest-updated first, without their pages. */
export async function listNotes(db: Db, userId: number): Promise<NoteSummary[]> {
  const rows = await db<RawNote[]>`
    select n.id, n.title, n.revision, n.created_at, n.updated_at,
      (select count(*)::int from note_pages p where p.note_id = n.id) as page_count
    from notes n
    where n.user_id = ${userId}
    order by n.updated_at desc, n.id`
  return rows.map(summaryOf)
}

/** Locks the reader's note for a change on `baseRevision`: `'missing'` when it isn't theirs, `'conflict'` when stale. */
export async function lockNote(db: Db, userId: number, noteId: string, baseRevision: number) {
  const [current] = await db<{ revision: number }[]>`
    select revision from notes where id = ${noteId} and user_id = ${userId} for update`
  if (!current) return 'missing'
  return current.revision === baseRevision ? null : 'conflict'
}

/** Moves a note locked on `baseRevision` to the next, as every page save and page-list change does. */
async function bumpRevision(db: Db, noteId: string, baseRevision: number): Promise<{ revision: number }> {
  await db`update notes set revision = revision + 1, updated_at = now() where id = ${noteId}`
  return { revision: baseRevision + 1 }
}

/**
 * Stores one page of a note, saved on `baseRevision`, and answers the note's new revision. A note saved since (in
 * another tab or on another device) is a `'conflict'`, and a page the note doesn't have is `'no-page'`; either way
 * nothing changes.
 */
export async function saveNotePage(
  pool: Pool,
  userId: number,
  noteId: string,
  pageId: string,
  page: NotePage,
  baseRevision: number,
): Promise<{ revision: number } | 'conflict' | 'missing' | 'no-page'> {
  if (!isUuid(noteId)) return 'missing'
  return pool.begin(async (tx) => {
    const refused = await lockNote(tx, userId, noteId, baseRevision)
    if (refused) return refused
    const [saved] = await tx<{ position: number }[]>`
      update note_pages set page = ${pageJson(tx, page)} where id = ${pageId} and note_id = ${noteId}
      returning position`
    if (!saved) return 'no-page'
    if (saved.position === 0) await refreshStrip(tx, noteId)
    return bumpRevision(tx, noteId, baseRevision)
  })
}

/**
 * Stores the note's first page, saved on `baseRevision`, for the release before pages: its editor sends one page with
 * no id. A note that release made while the deploy switched over has no page yet, and this gives it one.
 */
export async function saveFirstNotePage(
  pool: Pool,
  userId: number,
  noteId: string,
  page: NotePage,
  baseRevision: number,
): Promise<{ revision: number } | 'conflict' | 'missing'> {
  if (!isUuid(noteId)) return 'missing'
  return pool.begin(async (tx) => {
    const refused = await lockNote(tx, userId, noteId, baseRevision)
    if (refused) return refused
    /** The first page is always at position 0. The note's lock keeps another page from being added meanwhile. */
    const saved =
      await tx`update note_pages set page = ${pageJson(tx, page)} where note_id = ${noteId} and position = 0`
    if (saved.count === 0) {
      await tx`insert into note_pages (note_id, position, page) values (${noteId}, 0, ${pageJson(tx, page)})`
    }
    await refreshStrip(tx, noteId)
    return bumpRevision(tx, noteId, baseRevision)
  })
}

const isPageList = (pageIds: readonly string[]) =>
  pageIds.length >= 1 &&
  pageIds.length <= MAX_PAGES_PER_NOTE &&
  new Set(pageIds).size === pageIds.length &&
  pageIds.every(isUuid)

/**
 * Makes a note's pages exactly `pageIds`, in that order, on `baseRevision`: it deletes the pages not listed, adds an
 * empty page for each id the note doesn't have yet, and answers the new revision. An id another note's page has, or a
 * list that isn't 1 to 50 distinct ids, is `'invalid'`; added pages that would take the account past 2,000 are
 * `'page-limit'`. Nothing changes when it refuses.
 */
export async function setNotePages(
  pool: Pool,
  userId: number,
  noteId: string,
  pageIds: readonly string[],
  baseRevision: number,
): Promise<{ revision: number } | 'conflict' | 'missing' | 'invalid' | 'page-limit'> {
  if (!isUuid(noteId)) return 'missing'
  return pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    const refused = await lockNote(tx, userId, noteId, baseRevision)
    if (refused) return refused
    if (!isPageList(pageIds)) return 'invalid'
    const ids = [...pageIds]
    const held = await tx<{ id: string; note_id: string }[]>`
      select id, note_id from note_pages where id = any(${ids}::uuid[])`
    if (held.some((page) => page.note_id !== noteId)) return 'invalid'
    const added = ids.filter((id) => !held.some((page) => page.id === id))
    if (added.length > 0) {
      const [{ pages = 0 } = {}] = await tx<{ pages: number }[]>`
        select count(*)::int as pages from note_pages where note_id = ${noteId}`
      if ((await accountPageCount(tx, userId)) - pages + ids.length > MAX_NOTE_PAGES_PER_USER) return 'page-limit'
    }
    await tx`delete from note_pages where note_id = ${noteId} and id <> all(${ids}::uuid[])`
    await tx`
      insert into note_pages (id, note_id, position, page)
      select listed.id, ${noteId}, (listed.place - 1)::int, ${pageJson(tx, EMPTY_PAGE)}
      from unnest(${ids}::uuid[]) with ordinality as listed (id, place)
      where listed.id = any(${added}::uuid[])`
    await tx`
      update note_pages set position = (listed.place - 1)::int
      from unnest(${ids}::uuid[]) with ordinality as listed (id, place)
      where note_pages.id = listed.id and note_pages.note_id = ${noteId}`
    await refreshStrip(tx, noteId)
    return bumpRevision(tx, noteId, baseRevision)
  })
}

/** The reader's notes with these ids, without their pages or page counts, by id. */
export async function noteNames(
  db: Db,
  userId: number,
  ids: readonly string[],
): Promise<Map<string, Omit<NoteSummary, 'pageCount'>>> {
  if (ids.length === 0) return new Map()
  const rows = await db<Omit<RawNote, 'page_count'>[]>`
    select id, title, revision, created_at, updated_at from notes
    where id = any(${[...ids]}::uuid[]) and user_id = ${userId}`
  return new Map(
    rows.map((row) => [
      row.id,
      { id: row.id, title: row.title, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at },
    ]),
  )
}

/** The reader's note's revision, or `'missing'` when it isn't theirs. */
export async function noteRevision(db: Db, userId: number, id: string): Promise<{ revision: number } | 'missing'> {
  const [note] = await db<{ revision: number }[]>`select revision from notes where id = ${id} and user_id = ${userId}`
  return note ?? 'missing'
}

/** Renames a note, or clears its title with null. The revision counts page changes, so a rename leaves it as it is. */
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
