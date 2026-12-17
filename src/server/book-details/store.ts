import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import type { TextDirection } from '../../shared/content/direction.ts'
import type { CoverSource, LookupSource, PrivateCoverMeta } from '../../shared/content/private-book.ts'
import { type BookDetails, type FilledField, missingDetails } from '../../shared/import/details.ts'
import { checkCoverImage, type ImageInfo } from '../../shared/import/image.ts'
import type { Db, Pool } from '../db.ts'
import type { Fetched } from '../outbound.ts'

export interface NewCover {
  bytes: Uint8Array
  info: ImageInfo
  source: CoverSource
  sha256: string
}

export const newCover = (bytes: Uint8Array, info: ImageInfo, source: CoverSource): NewCover => ({
  bytes,
  info,
  source,
  sha256: createHash('sha256').update(bytes).digest('hex'),
})

export type CoverProblem = 'cover-too-large' | 'cover-failed'

/** The cover another site answered with, when it is a usable image, or why it isn't; null when none was asked for. */
export function fetchedCover(
  fetched: Fetched<Uint8Array> | null,
  source: CoverSource,
): { cover: NewCover | null; coverProblem?: CoverProblem } {
  if (!fetched) return { cover: null }
  if (!fetched.ok)
    return { cover: null, coverProblem: fetched.problem === 'too-large' ? 'cover-too-large' : 'cover-failed' }
  const checked = checkCoverImage(fetched.value)
  if (!checked.ok)
    return { cover: null, coverProblem: checked.problem === 'large' ? 'cover-too-large' : 'cover-failed' }
  return { cover: newCover(fetched.value, checked.info, source) }
}

export interface CoverColumns {
  cover_width: number | null
  cover_height: number | null
  cover_sha256: string | null
  cover_source: string | null
}

export function coverMetaOf(row: CoverColumns): PrivateCoverMeta | null {
  if (row.cover_width === null || row.cover_height === null || !row.cover_sha256 || !row.cover_source) return null
  return {
    width: row.cover_width,
    height: row.cover_height,
    sha256: row.cover_sha256,
    source: row.cover_source as CoverSource,
  }
}

async function upsertCover(tx: Db, bookId: string, cover: NewCover): Promise<void> {
  await tx`
    insert into user_book_covers (book_id, media_type, bytes, width, height, source, sha256)
    values (${bookId}, ${cover.info.type}, ${Buffer.from(cover.bytes)}, ${cover.info.width}, ${cover.info.height},
      ${cover.source}, ${cover.sha256})
    on conflict (book_id) do update set media_type = excluded.media_type, bytes = excluded.bytes,
      width = excluded.width, height = excluded.height, source = excluded.source, sha256 = excluded.sha256,
      updated_at = now()`
}

export function setCover(pool: Pool, userId: number, bookId: string, cover: NewCover): Promise<'ok' | 'missing'> {
  return pool.begin(async (tx): Promise<'ok' | 'missing'> => {
    const [book] = await tx`
      select id from user_books where id = ${bookId} and user_id = ${userId} and status in ('uploading', 'ready')
      for update`
    if (!book) return 'missing'
    await upsertCover(tx, bookId, cover)
    return 'ok'
  })
}

export async function isReadyBook(db: Db, userId: number, bookId: string): Promise<boolean> {
  const [book] = await db`select 1 from user_books where id = ${bookId} and user_id = ${userId} and status = 'ready'`
  return Boolean(book)
}

export async function removeCover(db: Db, userId: number, bookId: string): Promise<boolean> {
  const [book] = await db`select 1 from user_books where id = ${bookId} and user_id = ${userId}`
  if (!book) return false
  await db`delete from user_book_covers where book_id = ${bookId}`
  return true
}

export async function readCover(
  db: Db,
  userId: number,
  bookId: string,
): Promise<{ mediaType: 'image/jpeg' | 'image/png'; bytes: Uint8Array } | null> {
  const [row] = await db<{ media_type: 'image/jpeg' | 'image/png'; bytes: Buffer }[]>`
    select k.media_type, k.bytes
    from user_book_covers k join user_books b on b.id = k.book_id
    where k.book_id = ${bookId} and b.user_id = ${userId} and b.status = 'ready'`
  return row ? { mediaType: row.media_type, bytes: new Uint8Array(row.bytes) } : null
}

/** The type of each of the reader's stored covers, by book id; a book with none isn't in it. */
export async function coverTypes(db: Db, userId: number): Promise<Map<string, 'image/jpeg' | 'image/png'>> {
  const rows = await db<{ book_id: string; media_type: 'image/jpeg' | 'image/png' }[]>`
    select k.book_id, k.media_type from user_book_covers k join user_books b on b.id = k.book_id
    where b.user_id = ${userId}`
  return new Map(rows.map((row) => [row.book_id, row.media_type]))
}

/** What the book page's form edits. A language, direction or vertical setting left out stays as it is. */
export interface EditableDetails extends BookDetails {
  title: string
  author: string
  language?: string
  textDirection?: TextDirection | null
  vertical?: boolean
}

const EDITABLE: readonly (keyof EditableDetails)[] = [
  'title',
  'author',
  'description',
  'isbn',
  'publisher',
  'publishedYear',
  'series',
  'seriesNumber',
  'language',
  'textDirection',
  'vertical',
]

export function saveDetails(
  pool: Pool,
  userId: number,
  bookId: string,
  details: EditableDetails,
): Promise<{ changed: (keyof EditableDetails)[] } | 'missing'> {
  return pool.begin(async (tx) => {
    const [old] = await tx<
      {
        title: string
        author: string
        description: string | null
        isbn: string | null
        publisher: string | null
        publishedYear: number | null
        series: string | null
        seriesNumber: string | null
        language: string
        textDirection: TextDirection | null
        vertical: boolean
        article: boolean
      }[]
    >`
      select title, author, description, isbn, publisher, published_year as "publishedYear", series,
        series_number as "seriesNumber", language, text_direction as "textDirection", vertical,
        article_url is not null as article
      from user_books
      where id = ${bookId} and user_id = ${userId} and status = 'ready'
      for update`
    if (!old) return 'missing' as const
    /** An article has no series, so a crafted form post that sends one saves the rest without it. */
    const saved = {
      ...details,
      ...(old.article ? { series: null, seriesNumber: null } : {}),
      language: details.language ?? old.language,
      textDirection: details.textDirection === undefined ? old.textDirection : details.textDirection,
      vertical: details.vertical ?? old.vertical,
    }
    await tx`
      update user_books set title = ${saved.title}, author = ${saved.author}, description = ${saved.description},
        isbn = ${saved.isbn}, publisher = ${saved.publisher}, published_year = ${saved.publishedYear},
        series = ${saved.series}, series_number = ${saved.seriesNumber}, language = ${saved.language},
        text_direction = ${saved.textDirection}, vertical = ${saved.vertical}
      where id = ${bookId}`
    const before = { ...old, seriesNumber: old.seriesNumber === null ? null : Number(old.seriesNumber) }
    return { changed: EDITABLE.filter((key) => before[key] !== saved[key]) }
  })
}

/** Writes a series and the number in it together, as a number without its series isn't allowed. */
async function writeSeries(tx: Db, bookId: string, found: { series?: string | null; seriesNumber?: number | null }) {
  await tx`
    update user_books set series = ${found.series ?? null}, series_number = ${found.seriesNumber ?? null}
    where id = ${bookId}`
}

export interface AppliedMatch {
  description?: string | null
  isbn?: string | null
  publishedYear?: number | null
  publisher?: string | null
  series?: string | null
  seriesNumber?: number | null
  /** The Open Library work to link back to; null, from Google Books, leaves the book's as it is. */
  work: string | null
  cover?: NewCover | null
}

export type ApplyResult =
  | {
      changed: {
        description: boolean
        cover: boolean
        isbn: boolean
        year: boolean
        publisher: boolean
        series: boolean
      }
    }
  | 'missing'

/**
 * Writes a match the reader chose: its description and cover in place of the book's, and the rest only where the book
 * has none. An article gets no series, and a series' number comes only with its name.
 */
export function applyMatch(pool: Pool, userId: number, bookId: string, match: AppliedMatch): Promise<ApplyResult> {
  return pool.begin(async (tx): Promise<ApplyResult> => {
    const [book] = await tx<
      {
        description: string | null
        isbn: string | null
        published_year: number | null
        publisher: string | null
        fits_series: boolean
      }[]
    >`
      select description, isbn, published_year, publisher, series is null and article_url is null as fits_series
      from user_books
      where id = ${bookId} and user_id = ${userId} and status = 'ready'
      for update`
    if (!book) return 'missing'
    const description = match.description ?? null
    const isbn = book.isbn ?? match.isbn ?? null
    const year = book.published_year ?? match.publishedYear ?? null
    const publisher = book.publisher ?? match.publisher ?? null
    const series = book.fits_series && match.series ? match : null
    await tx`
      update user_books set description = ${description ?? book.description}, isbn = ${isbn},
        published_year = ${year}, publisher = ${publisher}, open_library_work = coalesce(${match.work}, open_library_work)
      where id = ${bookId}`
    if (series) await writeSeries(tx, bookId, series)
    if (match.cover) await upsertCover(tx, bookId, match.cover)
    return {
      changed: {
        description: description !== null && description !== book.description,
        cover: Boolean(match.cover),
        isbn: isbn !== book.isbn,
        year: year !== book.published_year,
        publisher: publisher !== book.publisher,
        series: series !== null,
      },
    }
  })
}

/** A ready book's ISBN and what it lacks of the details an ISBN can fill in, or null when the reader has no such book. */
export async function readMissing(
  db: Db,
  userId: number,
  bookId: string,
): Promise<{ isbn: string | null; missing: FilledField[] } | null> {
  const [book] = await db<
    {
      isbn: string | null
      description: string | null
      publishedYear: number | null
      publisher: string | null
      series: string | null
      hasCover: boolean
      article: boolean
    }[]
  >`
    select isbn, description, published_year as "publishedYear", publisher, series, article_url is not null as article,
      exists (select 1 from user_book_covers where book_id = user_books.id) as "hasCover"
    from user_books
    where id = ${bookId} and user_id = ${userId} and status = 'ready'`
  if (!book) return null
  /** An article has no series, so it lacks none. */
  const missing = missingDetails(book).filter((field) => field !== 'series' || !book.article)
  return { isbn: book.isbn, missing }
}

/** What a site gave for a book's ISBN, with nothing the book already had when it was asked. */
export interface FoundDetails {
  source: LookupSource
  /** The ISBN it was found by. */
  isbn: string
  description: string | null
  publishedYear: number | null
  publisher: string | null
  series: string | null
  seriesNumber: number | null
  cover: NewCover | null
  /** Open Library's work id, kept in open_library_work for the link back; null from Google Books. */
  work: string | null
}

/** A match found by a book's title and author, kept for the reader to confirm, with the details the book lacked. */
export interface FoundOffer {
  source: LookupSource
  /** The match's own page on its site. */
  url: string
  work: string | null
  title: string
  author: string | null
  description: string | null
  publishedYear: number | null
  series: string | null
  seriesNumber: number | null
  cover: NewCover | null
}

export type FillResult = { changed: Record<FilledField, boolean> } | 'missing'

/** Locks one of the reader's ready books until the transaction ends, and reads what it lacks; null for no such book. */
export async function lockReadyBook(tx: Db, userId: number, bookId: string) {
  const [locked] = await tx`
    select 1 from user_books where id = ${bookId} and user_id = ${userId} and status = 'ready' for update`
  return locked ? readMissing(tx, userId, bookId) : null
}

/**
 * Writes what was found into the `missing` fields of a book the transaction has locked, and answers which it filled.
 * Nothing the book has is replaced, its Open Library work included.
 */
export async function writeMissing(
  tx: Db,
  bookId: string,
  missing: readonly FilledField[],
  found: Omit<FoundDetails, 'source' | 'isbn'>,
): Promise<Record<FilledField, boolean>> {
  const fills = (field: FilledField, value: unknown) => value !== null && missing.includes(field)
  const changed = {
    cover: fills('cover', found.cover),
    description: fills('description', found.description),
    year: fills('year', found.publishedYear),
    publisher: fills('publisher', found.publisher),
    series: fills('series', found.series),
  }
  if (Object.values(changed).some(Boolean))
    await tx`
      update user_books set description = coalesce(description, ${found.description}),
        published_year = coalesce(published_year, ${found.publishedYear}),
        publisher = coalesce(publisher, ${found.publisher}),
        open_library_work = coalesce(open_library_work, ${found.work})
      where id = ${bookId}`
  if (changed.series) await writeSeries(tx, bookId, found)
  if (changed.cover && found.cover) await upsertCover(tx, bookId, found.cover)
  return changed
}

/**
 * Writes what an ISBN's lookup found into the fields the book still lacks, read again under its lock, so a detail the
 * reader gave while the sites were asked is kept. Nothing is written once the reader has changed the ISBN, as what was
 * found is then another book's.
 */
export function fillMissing(pool: Pool, userId: number, bookId: string, found: FoundDetails): Promise<FillResult> {
  return pool.begin(async (tx): Promise<FillResult> => {
    const book = await lockReadyBook(tx, userId, bookId)
    if (!book) return 'missing'
    return { changed: await writeMissing(tx, bookId, book.isbn === found.isbn ? book.missing : [], found) }
  })
}
