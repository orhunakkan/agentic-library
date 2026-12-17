import '@tanstack/react-start/server-only'
import type { DetailsOffer } from '../../shared/content/details-offer.ts'
import { type LookupSource, offerCoverImage } from '../../shared/content/private-book.ts'
import { UNKNOWN_AUTHOR } from '../../shared/import/blocks.ts'
import { FILLED_FIELDS, type FilledField } from '../../shared/import/details.ts'
import { comparable } from '../../shared/import/same-book.ts'
import type { Db, Pool } from '../db.ts'
import type { TitledBook } from './by-title.ts'
import { type FoundOffer, lockReadyBook, type NewCover, writeMissing } from './store.ts'

/** The most offers My books lists at once; the rest come up as these are answered. */
const LISTED_MAX = 50

/** Turns looking new books up by title on or off, and answers whether that changed it. */
export async function setTitleLookup(db: Db, userId: number, on: boolean): Promise<boolean> {
  const changed = await db`
    update users set look_up_titles = ${on} where id = ${userId} and look_up_titles <> ${on} returning id`
  return changed.length > 0
}

export async function titleLookupOn(db: Db, userId: number): Promise<boolean> {
  const [reader] = await db<{ on: boolean }[]>`select look_up_titles as on from users where id = ${userId}`
  return reader?.on === true
}

/**
 * One of the reader's books as it is looked up by title; null when they didn't turn that on, when it was offered a match
 * before, for an article, and for a book whose author nobody named, as no match's author could be the same.
 */
export async function bookToLookUp(db: Db, userId: number, bookId: string): Promise<TitledBook | null> {
  const [book] = await db<TitledBook[]>`
    select b.title, b.author, b.language, b.audio_ms::float8 as "audioMs"
    from user_books b join users u on u.id = b.user_id
    where b.id = ${bookId} and b.user_id = ${userId} and u.look_up_titles and b.article_url is null
      and not exists (select 1 from book_detail_offers o where o.book_id = b.id)`
  return book && book.author !== UNKNOWN_AUTHOR && comparable(book.author) ? book : null
}

/** Keeps a match for the reader to confirm, and answers whether it did: not for a book gone, or offered one before. */
export async function saveOffer(db: Db, userId: number, bookId: string, offer: FoundOffer): Promise<boolean> {
  const { cover } = offer
  const saved = await db`
    insert into book_detail_offers (book_id, source, url, work, title, author, description, published_year, series,
      series_number, cover, cover_type, cover_width, cover_height, cover_sha256)
    select id, ${offer.source}, ${offer.url}, ${offer.work}, ${offer.title}, ${offer.author}, ${offer.description},
      ${offer.publishedYear}::integer, ${offer.series}, ${offer.seriesNumber}::numeric,
      ${cover && Buffer.from(cover.bytes)}::bytea, ${cover?.info.type ?? null}, ${cover?.info.width ?? null}::integer,
      ${cover?.info.height ?? null}::integer, ${cover?.sha256 ?? null}
    from user_books where id = ${bookId} and user_id = ${userId}
    on conflict (book_id) do nothing
    returning book_id`
  return saved.length > 0
}

interface OfferRow {
  bookId: string
  bookTitle: string
  bookAuthor: string
  source: LookupSource
  url: string
  title: string
  author: string | null
  year: number | null
  description: string | null
  series: string | null
  seriesNumber: number | null
  coverSha256: string | null
  coverWidth: number | null
  coverHeight: number | null
  adds: Record<FilledField, boolean>
}

/** The offers the reader hasn't answered that would still add something, newest first; one book's when it is named. */
async function openOffers(db: Db, userId: number, bookId: string | null): Promise<DetailsOffer[]> {
  const rows = await db<OfferRow[]>`
    select * from (
      select b.id as "bookId", b.title as "bookTitle", b.author as "bookAuthor", o.source, o.url, o.title, o.author,
        o.published_year as year, o.description, o.series, o.series_number::float8 as "seriesNumber",
        o.cover_sha256 as "coverSha256", o.cover_width as "coverWidth", o.cover_height as "coverHeight", o.offered_at,
        jsonb_build_object(
          'cover', o.cover is not null and not exists (select 1 from user_book_covers k where k.book_id = b.id),
          'description', o.description is not null and b.description is null,
          'year', o.published_year is not null and b.published_year is null,
          'publisher', false,
          'series', o.series is not null and b.series is null and b.article_url is null
        ) as adds
      from book_detail_offers o join user_books b on b.id = o.book_id
      where b.user_id = ${userId} and o.answered_at is null ${bookId ? db`and b.id = ${bookId}` : db``}
    ) offers
    where adds @> any (array['{"cover": true}', '{"description": true}', '{"year": true}', '{"series": true}']::jsonb[])
    order by offered_at desc, "bookId"
    limit ${LISTED_MAX}`
  return rows.map((row) => ({
    book: { id: row.bookId, title: row.bookTitle, author: row.bookAuthor },
    source: row.source,
    url: row.url,
    title: row.title,
    author: row.author,
    year: row.year,
    description: row.description,
    series: row.series === null ? null : { name: row.series, number: row.seriesNumber },
    cover:
      row.coverSha256 === null || row.coverWidth === null || row.coverHeight === null
        ? null
        : offerCoverImage(row.bookId, { sha256: row.coverSha256, width: row.coverWidth, height: row.coverHeight }),
    adds: FILLED_FIELDS.filter((field) => row.adds[field]),
  }))
}

/** The open offer for one of the reader's books, or null. */
export const offerFor = async (db: Db, userId: number, bookId: string): Promise<DetailsOffer | null> =>
  (await openOffers(db, userId, bookId))[0] ?? null

/** The reader's open offers, the newest first, fifty at most. */
export const listOffers = (db: Db, userId: number): Promise<DetailsOffer[]> => openOffers(db, userId, null)

/** The cover of an offer the reader hasn't answered. */
export async function offerCover(
  db: Db,
  userId: number,
  bookId: string,
): Promise<{ mediaType: 'image/jpeg' | 'image/png'; bytes: Uint8Array } | null> {
  const [row] = await db<{ type: 'image/jpeg' | 'image/png'; cover: Buffer }[]>`
    select o.cover_type as type, o.cover
    from book_detail_offers o join user_books b on b.id = o.book_id
    where o.book_id = ${bookId} and b.user_id = ${userId} and o.answered_at is null and o.cover is not null`
  return row ? { mediaType: row.type, bytes: new Uint8Array(row.cover) } : null
}

/** Marks an open offer answered, and empties what there is no more use for. */
const answerOffer = (db: Db, userId: number, bookId: string) => db`
  update book_detail_offers o set answered_at = now(), description = null, cover = null, cover_type = null,
    cover_width = null, cover_height = null, cover_sha256 = null
  from user_books b
  where o.book_id = ${bookId} and b.id = o.book_id and b.user_id = ${userId} and o.answered_at is null
  returning o.book_id`

interface StoredOffer extends Omit<FoundOffer, 'cover' | 'url' | 'title' | 'author'> {
  cover: Buffer | null
  type: 'image/jpeg' | 'image/png' | null
  width: number | null
  height: number | null
  sha256: string | null
}

function storedCover({ cover, type, width, height, sha256, source }: StoredOffer): NewCover | null {
  if (!cover || !type || width === null || height === null || sha256 === null) return null
  return { bytes: new Uint8Array(cover), info: { type, width, height }, source, sha256 }
}

/**
 * Fills a book's missing details from the match offered for it, and marks the offer answered. Only what the book lacks
 * now is filled, read under its lock. 'gone' for an offer already answered, not the reader's, or with nothing to add.
 */
export function applyOffer(
  pool: Pool,
  userId: number,
  bookId: string,
): Promise<{ changed: Record<FilledField, boolean>; source: LookupSource } | 'gone'> {
  return pool.begin(async (tx) => {
    const book = await lockReadyBook(tx, userId, bookId)
    if (!book) return 'gone'
    const [offer] = await tx<StoredOffer[]>`
      select source, work, description, published_year as "publishedYear", series,
        series_number::float8 as "seriesNumber", cover, cover_type as type, cover_width as width,
        cover_height as height, cover_sha256 as sha256
      from book_detail_offers where book_id = ${bookId} and answered_at is null
      for update`
    if (!offer) return 'gone'
    const found = { ...offer, publisher: null, cover: storedCover(offer) }
    const changed = await writeMissing(tx, bookId, book.missing, found)
    if (!Object.values(changed).some(Boolean)) return 'gone'
    await answerOffer(tx, userId, bookId)
    return { changed, source: offer.source }
  })
}

/** Turns an offer down for good. 'gone' for one already answered, or not the reader's. */
export const dismissOffer = async (db: Db, userId: number, bookId: string): Promise<'ok' | 'gone'> =>
  (await answerOffer(db, userId, bookId)).length ? 'ok' : 'gone'
