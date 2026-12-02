import '@tanstack/react-start/server-only'
import type { PrivateCoverMeta } from '../../shared/content/private-book.ts'
import { type CoverColumns, coverMetaOf } from '../book-details/store.ts'
import type { Db, Pool } from '../db.ts'
import { COVER_COLUMNS } from '../user-books.ts'

/** One side of an audiobook and ebook pair, as the other side's page names it. */
export interface PairedBook {
  id: string
  title: string
  author: string
}

export type PairResult = 'ok' | 'missing' | 'not_ebook' | 'taken'

/**
 * Pairs the reader's ready audiobook with one of their own ready text books that isn't an article, moving the
 * audiobook off any ebook it had. Refused when another of their audiobooks has that ebook already. Postgres keeps the
 * two books with one reader and one audiobook per ebook (`0031_audiobook_ebook.sql`); the rest is checked here, under
 * the user-row lock.
 */
export function pairAudiobook(pool: Pool, userId: number, audiobookId: string, ebookId: string): Promise<PairResult> {
  return pool.begin(async (tx): Promise<PairResult> => {
    await tx`select id from users where id = ${userId} for update`
    const audiobook = await tx`
      select 1 from user_books
      where id = ${audiobookId} and user_id = ${userId} and status = 'ready' and format = 'audio'`
    if (!audiobook.length) return 'missing'
    /** Locked so a delete in another tab waits, and then this sees the ebook gone, instead of failing the key. */
    const ebook = await tx`
      select 1 from user_books
      where id = ${ebookId} and user_id = ${userId} and status = 'ready' and format is null and article_url is null
      for key share`
    if (!ebook.length) return 'not_ebook'
    const holder = await tx`
      select 1 from user_books where ebook_id = ${ebookId} and user_id = ${userId} and id <> ${audiobookId}`
    if (holder.length) return 'taken'
    await tx`update user_books set ebook_id = ${ebookId} where id = ${audiobookId}`
    return 'ok'
  })
}

/** Unpairs the reader's ready audiobook; false when there is no such audiobook. */
export async function unpairAudiobook(db: Db, userId: number, audiobookId: string): Promise<boolean> {
  const result = await db`
    update user_books set ebook_id = null
    where id = ${audiobookId} and user_id = ${userId} and status = 'ready' and format = 'audio'`
  return result.count > 0
}

/** The ready ebook the reader's ready audiobook is paired with, or null. */
export async function pairedEbook(db: Db, userId: number, audiobookId: string): Promise<PairedBook | null> {
  const [row] = await db<PairedBook[]>`
    select e.id, e.title, e.author
    from user_books a join user_books e on e.id = a.ebook_id and e.user_id = a.user_id
    where a.id = ${audiobookId} and a.user_id = ${userId} and a.status = 'ready' and a.format = 'audio'
      and e.status = 'ready'`
  return row ?? null
}

/** The ready audiobook paired with the reader's ready ebook, with its cover for the player, or null. */
export async function pairedAudiobook(
  db: Db,
  userId: number,
  ebookId: string,
): Promise<(PairedBook & { cover: PrivateCoverMeta | null }) | null> {
  const [row] = await db<(PairedBook & CoverColumns)[]>`
    select a.id, a.title, a.author, ${db.unsafe(COVER_COLUMNS)}
    from user_books a join user_books e on e.id = a.ebook_id and e.user_id = a.user_id
      left join user_book_covers k on k.book_id = a.id
    where e.id = ${ebookId} and e.user_id = ${userId} and e.status = 'ready'
      and a.status = 'ready' and a.format = 'audio'`
  return row ? { id: row.id, title: row.title, author: row.author, cover: coverMetaOf(row) } : null
}

/** The reader's ready text books that aren't articles and no audiobook has yet, by title. */
export async function ebookChoices(db: Db, userId: number): Promise<PairedBook[]> {
  const rows = await db<PairedBook[]>`
    select b.id, b.title, b.author from user_books b
    where b.user_id = ${userId} and b.status = 'ready' and b.format is null and b.article_url is null
      and not exists (select 1 from user_books a where a.ebook_id = b.id)
    order by lower(b.title), b.id`
  return [...rows]
}
