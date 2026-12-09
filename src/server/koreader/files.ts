import '@tanstack/react-start/server-only'
import type { KoreaderFormat } from '../../shared/koreader/source.ts'
import type { Db } from '../db.ts'

/** The place KOReader last sent for a book, as it sent it, with the server's time then. */
export interface KoreaderPlace {
  progress: string
  percentage: number
  deviceId: string
  at: Date
}

/** The file a private book was imported from, as KOReader finds it, and KOReader's last place in it. */
export interface KoreaderFile {
  bookId: string
  partialMd5: string
  nameMd5: string
  format: KoreaderFormat
  fragments: (number | null)[] | null
  pdfPages: number | null
  linkedAt: Date
  ko: KoreaderPlace | null
}

export interface LinkInput {
  partialMd5: string
  nameMd5: string
  format: KoreaderFormat
  fragments: (number | null)[] | null
  pdfPages: number | null
}

interface Raw {
  user_book_id: string
  partial_md5: string
  name_md5: string
  format: KoreaderFormat
  fragments: (number | null)[] | null
  pdf_pages: number | null
  linked_at: Date
  ko_progress: string | null
  ko_percentage: number | null
  ko_device_id: string | null
  ko_at: Date | null
}

/** KOReader's last place from a row's `ko_` columns, or null when it has sent none since the book was linked. */
export const koreaderPlaceOf = (
  row: Pick<Raw, 'ko_progress' | 'ko_percentage' | 'ko_device_id' | 'ko_at'>,
): KoreaderPlace | null =>
  row.ko_at && row.ko_progress !== null && row.ko_percentage !== null
    ? { progress: row.ko_progress, percentage: row.ko_percentage, deviceId: row.ko_device_id ?? '', at: row.ko_at }
    : null

const toFile = (row: Raw): KoreaderFile => ({
  bookId: row.user_book_id,
  partialMd5: row.partial_md5,
  nameMd5: row.name_md5,
  format: row.format,
  fragments: row.fragments,
  pdfPages: row.pdf_pages,
  linkedAt: row.linked_at,
  ko: koreaderPlaceOf(row),
})

const COLUMNS = (db: Db) => db`
  user_book_id, partial_md5, name_md5, format, fragments, pdf_pages, linked_at, ko_progress, ko_percentage,
  ko_device_id, ko_at`

/**
 * Links one of the reader's books to the file it was imported from, replacing any link it had and the KOReader place
 * kept with it. The caller checks the book is the reader's own ready text book. Answers when it was linked.
 */
export async function linkFile(db: Db, userId: number, bookId: string, input: LinkInput): Promise<Date> {
  const [row] = await db<{ linked_at: Date }[]>`
    insert into koreader_files (user_book_id, user_id, partial_md5, name_md5, format, fragments, pdf_pages)
    values (${bookId}, ${userId}, ${input.partialMd5}, ${input.nameMd5}, ${input.format},
      ${input.fragments}::integer[], ${input.pdfPages})
    on conflict (user_book_id) do update set
      partial_md5 = excluded.partial_md5, name_md5 = excluded.name_md5, format = excluded.format,
      fragments = excluded.fragments, pdf_pages = excluded.pdf_pages, linked_at = now(),
      ko_progress = null, ko_percentage = null, ko_device_id = null, ko_at = null
    where koreader_files.user_id = excluded.user_id
    returning linked_at`
  if (!row) throw new Error('the link was not stored')
  return row.linked_at
}

/** Forgets the file of one of the reader's books; answers whether it had one. */
export async function unlinkFile(db: Db, userId: number, bookId: string): Promise<boolean> {
  const rows = await db`delete from koreader_files where user_book_id = ${bookId} and user_id = ${userId}`
  return rows.count > 0
}

/** The file one of the reader's books is linked to, or null. */
export async function fileFor(db: Db, userId: number, bookId: string): Promise<KoreaderFile | null> {
  const [row] = await db<Raw[]>`
    select ${COLUMNS(db)} from koreader_files where user_book_id = ${bookId} and user_id = ${userId}`
  return row ? toFile(row) : null
}

/**
 * The reader's book KOReader means by a document digest, by either fingerprint. When two books came from one file,
 * the one linked last.
 */
export async function findByDigest(db: Db, userId: number, digest: string): Promise<KoreaderFile | null> {
  const lower = digest.toLowerCase()
  const [row] = await db<Raw[]>`
    select ${COLUMNS(db)} from koreader_files
    where user_id = ${userId} and (partial_md5 = ${lower} or name_md5 = ${lower})
    order by linked_at desc, user_book_id
    limit 1`
  return row ? toFile(row) : null
}

/**
 * Keeps the place KOReader sent for one of the reader's books, as it sent it, with the time Folio stored its own place
 * from it, so KOReader gets it back unchanged while Folio's place hasn't moved since. Only when Folio's place is the
 * one stored at that time: when a newer place kept it, or a later push overtook this one, KOReader's place isn't kept.
 */
export async function saveKoPlace(db: Db, userId: number, bookId: string, place: KoreaderPlace): Promise<void> {
  await db`
    update koreader_files set ko_progress = ${place.progress}, ko_percentage = ${place.percentage},
      ko_device_id = ${place.deviceId}, ko_at = ${place.at}
    where user_book_id = ${bookId} and user_id = ${userId}
      and exists (
        select 1 from reading_places r
        where r.user_id = ${userId} and r.user_book_id = ${bookId} and r.at = ${place.at}
      )`
}
