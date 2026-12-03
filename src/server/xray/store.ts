import '@tanstack/react-start/server-only'
import type { XrayChapterEntry } from '~/shared/xray/contract'
import { onBook, onBookConflict, ownedBook } from '../books/book.ts'
import type { BookRef } from '../books/ref.ts'
import type { Db } from '../db.ts'

/** One built chapter of a reader's X-Ray. */
export interface ChapterRow {
  chapterIndex: number
  /** Null for the whole chapter, or the book page index a build of the reader's current chapter stopped at. */
  toPage: number | null
  textHash: string
  model: string
  entries: XrayChapterEntry[]
}

/** The chapters of a book the reader has built, in reading order. */
export async function chapterRows(db: Db, userId: number, book: BookRef): Promise<ChapterRow[]> {
  const rows = await db<
    { chapter_index: number; to_page: number | null; text_hash: string; model: string; entries: XrayChapterEntry[] }[]
  >`
    select chapter_index, to_page, text_hash, model, entries from xray_chapters
    where user_id = ${userId} and ${onBook(db, book)} order by chapter_index`
  return rows.map((row) => ({
    chapterIndex: row.chapter_index,
    toPage: row.to_page,
    textHash: row.text_hash,
    model: row.model,
    entries: row.entries,
  }))
}

export interface BuiltChapter extends ChapterRow {
  inputTokens: number
  outputTokens: number
}

/**
 * Saves a chapter's entries, replacing any row the reader had for that chapter, whole or partial. Nothing is saved
 * for a private book the reader no longer has; answers whether a row was saved.
 */
export async function saveChapter(db: Db, userId: number, book: BookRef, chapter: BuiltChapter): Promise<boolean> {
  const result = await db`
    insert into xray_chapters (user_id, book_slug, user_book_id, chapter_index, to_page, text_hash, model, entries,
      input_tokens, output_tokens)
    select ${userId}::bigint, ${book.slug}::text, ${book.userBookId}::uuid, ${chapter.chapterIndex}::int,
      ${chapter.toPage}::int, ${chapter.textHash}::text, ${chapter.model}::text, ${db.json(chapter.entries as never)},
      ${chapter.inputTokens}::int, ${chapter.outputTokens}::int
    where ${ownedBook(db, userId, book)}
    on conflict ${onBookConflict(db, book, { keys: ['chapter_index'] })}
    do update set to_page = excluded.to_page, text_hash = excluded.text_hash, model = excluded.model,
      entries = excluded.entries, input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens,
      created_at = now()`
  return result.count > 0
}

/** Deletes the reader's X-Ray of a book, and answers how many chapters it held. */
export async function deleteBookXray(db: Db, userId: number, book: BookRef): Promise<number> {
  const result = await db`delete from xray_chapters where user_id = ${userId} and ${onBook(db, book)}`
  return result.count
}
