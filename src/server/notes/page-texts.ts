import '@tanstack/react-start/server-only'
import type { PageText, PageTextCorrection } from '~/shared/notes/ai-contract'
import type { NotePage } from '~/shared/notes/format'
import { isUuid } from '../../shared/uuid.ts'
import type { Db, Pool } from '../db.ts'
import { lockNote } from './store.ts'

/**
 * A page of the reader's note as stored, with the md5 its text is compared by, read in the same query: of the page's
 * JSON without its template, as a model reads the ink alone. For a page with no template that is the whole JSON, so the
 * texts stored before there were templates still match.
 */
export interface StoredPage {
  page: NotePage
  md5: string
}

/**
 * A page's text, which a model read or the reader typed, whether the page is still as it was then, and what the reader
 * last typed for it: theirs is the text in use while the two are the same.
 */
export interface StoredPageText {
  pageId: string
  text: string
  /** The model that last read the page, or null when none has. */
  model: string | null
  readAt: Date
  current: boolean
  own: { text: string; at: Date } | null
}

interface PageTextRow {
  page_id: string
  text: string
  model: string | null
  read_at: Date
  current: boolean
  own_text: string | null
  own_at: Date | null
}

const storedText = (row: PageTextRow): StoredPageText => ({
  pageId: row.page_id,
  text: row.text,
  model: row.model,
  readAt: row.read_at,
  current: row.current,
  own: row.own_text === null || row.own_at === null ? null : { text: row.own_text, at: row.own_at },
})

/** A page's stored text as the browser is sent it. */
export const pageTextView = (stored: StoredPageText): PageText => ({
  ...stored,
  readAt: stored.readAt.toISOString(),
  own: stored.own && { text: stored.own.text, at: stored.own.at.toISOString() },
})

/** A page of the reader's note with the md5 its text is compared by, or null when it isn't theirs. */
export async function storedPage(db: Db, userId: number, noteId: string, pageId: string): Promise<StoredPage | null> {
  if (!isUuid(noteId) || !isUuid(pageId)) return null
  const [row] = await db<StoredPage[]>`
    select p.page, md5((p.page - 'template')::text) as md5
    from note_pages p join notes n on n.id = p.note_id
    where p.id = ${pageId} and p.note_id = ${noteId} and n.user_id = ${userId}`
  return row ?? null
}

/**
 * Keeps the text a model read from a page of the reader's note, replacing any text read before but leaving what the
 * reader typed for the page beside it. `pageMd5` is the md5 of the page as it was read, so text read from a page saved
 * since is stored as out of date. A current text is never replaced by one read from an older page, as when two reads of
 * the page overlap, nor is the reader's own by any read of the same ink, as by one under way when they saved it: either
 * answers `'kept'`. `'missing'` when the page isn't the reader's.
 */
export async function savePageText(
  db: Db,
  userId: number,
  noteId: string,
  pageId: string,
  read: { text: string; model: string; pageMd5: string },
): Promise<'saved' | 'kept' | 'missing'> {
  if (!isUuid(noteId) || !isUuid(pageId)) return 'missing'
  const saved = await db`
    insert into note_page_texts (page_id, text, page_md5, model)
    select p.id, ${read.text}, ${read.pageMd5}, ${read.model}
    from note_pages p join notes n on n.id = p.note_id
    where p.id = ${pageId} and p.note_id = ${noteId} and n.user_id = ${userId}
    on conflict (page_id) do update
      set text = excluded.text, page_md5 = excluded.page_md5, model = excluded.model, read_at = now()
      where note_page_texts.page_md5 <> (select md5((page - 'template')::text) from note_pages where id = excluded.page_id)
        or (excluded.page_md5 = note_page_texts.page_md5
          and note_page_texts.text is distinct from note_page_texts.own_text)`
  if (saved.count > 0) return 'saved'
  return (await storedPage(db, userId, noteId, pageId)) ? 'kept' : 'missing'
}

/** The text of each page of the reader's note that has some, in page order. */
export async function pageTexts(db: Db, userId: number, noteId: string): Promise<StoredPageText[]> {
  if (!isUuid(noteId)) return []
  const rows = await db<PageTextRow[]>`
    select t.page_id, t.text, t.model, t.read_at, t.own_text, t.own_at,
      t.page_md5 = md5((p.page - 'template')::text) as current
    from note_page_texts t
      join note_pages p on p.id = t.page_id
      join notes n on n.id = p.note_id
    where p.note_id = ${noteId} and n.user_id = ${userId}
    order by p.position`
  return rows.map(storedText)
}

/**
 * Keeps the text the reader typed for a page as the page's text, current for the page as it is now, or deletes the
 * page's text when theirs is empty, which answers null. Refused, changing nothing: `'missing'` when the page isn't the
 * reader's, `'conflict'` when the note isn't at `revision`, as when its ink was changed elsewhere, `'empty'` for a text
 * of a page with no ink, whose old text can still be removed, and `'changed'` when the page's text isn't `basedOn`, as
 * when another tab saved one. A save or removal that is there already, as when it is sent again after its answer was
 * lost, is answered as done. The note is locked, so the page can't change meanwhile; a read ending at the same moment
 * is settled by the row itself.
 */
export async function saveOwnText(
  pool: Pool,
  userId: number,
  noteId: string,
  pageId: string,
  { text, basedOn, revision }: Omit<PageTextCorrection, 'pageId'>,
): Promise<StoredPageText | null | 'missing' | 'conflict' | 'empty' | 'changed'> {
  if (!isUuid(noteId) || !isUuid(pageId)) return 'missing'
  return pool.begin(async (tx) => {
    const refused = await lockNote(tx, userId, noteId, revision)
    if (refused) return refused
    const stored = await storedPage(tx, userId, noteId, pageId)
    if (!stored) return 'missing'
    if (text === '') {
      await tx`delete from note_page_texts where page_id = ${pageId} and text = ${basedOn}`
      const left = await tx`select 1 from note_page_texts where page_id = ${pageId}`
      return left.count > 0 ? 'changed' : null
    }
    if (stored.page.strokes.length === 0) return 'empty'
    const [saved] =
      basedOn === null
        ? await tx<PageTextRow[]>`
            insert into note_page_texts (page_id, text, page_md5, own_text, own_at)
            values (${pageId}, ${text}, ${stored.md5}, ${text}, now())
            on conflict (page_id) do nothing
            returning *, true as current`
        : await tx<PageTextRow[]>`
            update note_page_texts set text = ${text}, page_md5 = ${stored.md5}, own_text = ${text}, own_at = now()
            where page_id = ${pageId} and text = ${basedOn}
            returning *, true as current`
    if (saved) return storedText(saved)
    const [same] = await tx<PageTextRow[]>`
      select *, true as current from note_page_texts
      where page_id = ${pageId} and text = ${text} and own_text = ${text} and page_md5 = ${stored.md5}`
    return same ? storedText(same) : 'changed'
  })
}

/**
 * Drops what the reader typed for a page, keeping the text read since, and answers the page's text; null when the page
 * has none or isn't the reader's. The reader's text stays while it is the page's text, as when another tab took it up
 * again, so it is never left without saying whose it is.
 */
export async function dropOwnText(
  db: Db,
  userId: number,
  noteId: string,
  pageId: string,
): Promise<StoredPageText | null> {
  if (!isUuid(noteId) || !isUuid(pageId)) return null
  await db`
    update note_page_texts t set own_text = null, own_at = null
    from note_pages p join notes n on n.id = p.note_id
    where t.page_id = ${pageId} and p.id = t.page_id and p.note_id = ${noteId} and n.user_id = ${userId}
      and t.text <> t.own_text`
  return (await pageTexts(db, userId, noteId)).find((text) => text.pageId === pageId) ?? null
}

/** The text of the first page of each of these notes of the reader's, while that page is as it was then. */
export async function firstPageTexts(db: Db, userId: number, noteIds: readonly string[]): Promise<Map<string, string>> {
  if (noteIds.length === 0) return new Map()
  const rows = await db<{ note_id: string; text: string }[]>`
    select p.note_id, t.text
    from note_page_texts t
      join note_pages p on p.id = t.page_id
      join notes n on n.id = p.note_id
    where p.note_id = any(${[...noteIds]}::uuid[]) and p.position = 0 and n.user_id = ${userId}
      and t.page_md5 = md5((p.page - 'template')::text)`
  return new Map(rows.map((row) => [row.note_id, row.text]))
}

/** The text of the pages of each of the reader's notes, in page order, by note id, for search. */
export async function noteTexts(db: Db, userId: number): Promise<Map<string, string[]>> {
  const rows = await db<{ note_id: string; texts: string[] }[]>`
    select p.note_id, array_agg(t.text order by p.position) as texts
    from note_page_texts t
      join note_pages p on p.id = t.page_id
      join notes n on n.id = p.note_id
    where n.user_id = ${userId}
    group by p.note_id`
  return new Map(rows.map((row) => [row.note_id, row.texts]))
}
