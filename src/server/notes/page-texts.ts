import '@tanstack/react-start/server-only'
import type { PageText } from '~/shared/notes/ai-contract'
import type { NotePage } from '~/shared/notes/format'
import { isUuid } from '../../shared/uuid.ts'
import type { Db } from '../db.ts'

/**
 * A page of the reader's note as stored, with the md5 its text is compared by, read in the same query: of the page's
 * JSON without its template, as a model reads the ink alone. For a page with no template that is the whole JSON, so the
 * texts stored before there were templates still match.
 */
export interface StoredPage {
  page: NotePage
  md5: string
}

/** The text a model read from a page, and whether the page is still as it was when it was read. */
export interface StoredPageText {
  pageId: string
  text: string
  model: string
  readAt: Date
  current: boolean
}

/** A page's stored text as the browser is sent it. */
export const pageTextView = (stored: StoredPageText): PageText => ({ ...stored, readAt: stored.readAt.toISOString() })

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
 * Keeps the text a model read from a page of the reader's note, replacing any text read before. `pageMd5` is the md5
 * of the page as it was read, so text read from a page saved since is stored as out of date. A current text is never
 * replaced by one read from an older page, as when two reads of the page overlap: that answers `'kept'`. `'missing'`
 * when the page isn't the reader's.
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
      where excluded.page_md5 = (select md5((page - 'template')::text) from note_pages where id = excluded.page_id)
        or note_page_texts.page_md5 <> (select md5((page - 'template')::text) from note_pages where id = excluded.page_id)`
  if (saved.count > 0) return 'saved'
  return (await storedPage(db, userId, noteId, pageId)) ? 'kept' : 'missing'
}

/** The text read from each page of the reader's note that has some, in page order. */
export async function pageTexts(db: Db, userId: number, noteId: string): Promise<StoredPageText[]> {
  if (!isUuid(noteId)) return []
  return db<StoredPageText[]>`
    select t.page_id as "pageId", t.text, t.model, t.read_at as "readAt", t.page_md5 = md5((p.page - 'template')::text) as current
    from note_page_texts t
      join note_pages p on p.id = t.page_id
      join notes n on n.id = p.note_id
    where p.note_id = ${noteId} and n.user_id = ${userId}
    order by p.position`
}

/** The text read from the first page of each of these notes of the reader's, while that page is as it was then. */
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

/** The text read from the pages of each of the reader's notes, in page order, by note id, for search. */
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
