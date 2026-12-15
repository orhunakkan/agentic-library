import '@tanstack/react-start/server-only'
import type { Stars } from '~/shared/ratings/ratings'
import { onBook, onBookConflict, onReadableBook, ownedBook, ownsBook } from '../books/book.ts'
import { type BookRef, bookOf, slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'

/**
 * A rating's stars, read from a `book_ratings` row. The previous release writes only `stars`, so `half_stars` counts
 * only while it rounds up to them.
 */
export const starsOfRow = (db: Db) => db`
  (case when half_stars in (stars * 2 - 1, stars * 2) then half_stars else stars * 2 end / 2.0)::float8 as stars`

export async function getRating(db: Db, userId: number, book: BookRef): Promise<Stars | null> {
  const [row] = await db<{ stars: Stars }[]>`
    select ${starsOfRow(db)} from book_ratings
    where user_id = ${userId} and ${onBook(db, book)} and ${ownedBook(db, userId, book)}`
  return row ? row.stars : null
}

/** Every rating of a book the reader can open, by slug, for the library page's smart shelves. */
export async function ratingsByBook(db: Db, userId: number): Promise<Record<string, Stars>> {
  const rows = await db<{ book_slug: string | null; user_book_id: string | null; stars: Stars }[]>`
    select r.book_slug, r.user_book_id, ${starsOfRow(db)} from book_ratings r
    where r.user_id = ${userId} and ${onReadableBook(db, userId, 'r')}`
  return Object.fromEntries(rows.map((row) => [slugOf(bookOf(row)), row.stars]))
}

const isForeignKeyError = (error: unknown) => (error as { code?: string }).code === '23503'

export async function setRating(db: Db, userId: number, book: BookRef, stars: Stars): Promise<'ok' | 'missing'> {
  const halfStars = stars * 2
  try {
    const rows = await db`
      insert into book_ratings (user_id, book_slug, user_book_id, stars, half_stars)
      select ${userId}::bigint, ${book.slug}::text, ${book.userBookId}::uuid, ${Math.ceil(stars)}::int, ${halfStars}::int
      where ${ownedBook(db, userId, book)}
      on conflict ${onBookConflict(db, book)}
      do update set stars = excluded.stars, half_stars = excluded.half_stars, rated_at = now()
      returning 1`
    return rows.length ? 'ok' : 'missing'
  } catch (error) {
    if (isForeignKeyError(error)) return 'missing'
    throw error
  }
}

export async function clearRating(db: Db, userId: number, book: BookRef): Promise<'ok' | 'missing'> {
  if (!(await ownsBook(db, userId, book))) return 'missing'
  await db`delete from book_ratings where user_id = ${userId} and ${onBook(db, book)}`
  return 'ok'
}
