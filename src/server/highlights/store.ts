import '@tanstack/react-start/server-only'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '../../shared/highlights/limits.ts'
import { MAX_TAGS_IN_USE, type TagCount } from '../../shared/highlights/tags.ts'
import { isUuid } from '../../shared/uuid.ts'
import { type Capped, type CappedRaw, insertCapped, onBook } from '../books/book.ts'
import { type BookRef, bookOf, slugOf } from '../books/ref.ts'
import type { Db, PageCursor, Pool } from '../db.ts'
import { queueEvent } from '../webhooks/store.ts'

export const isHighlightId = isUuid

export interface HighlightRow {
  id: string
  chapter: string | null
  page: number
  start: number
  end: number
  exact: string
  prefix: string
  suffix: string
  color: string
  style: string
  note: string | null
  tags: string[]
  createdAt: Date
  updatedAt: Date
}

/**
 * A highlight to make; `id` when the browser chose it, so the same create sent again makes one highlight. Without
 * `tags` it gets none.
 */
export type NewHighlight = Omit<HighlightRow, 'id' | 'tags' | 'createdAt' | 'updatedAt'> & {
  id?: string
  tags?: string[]
}

const COLUMNS = [
  'id',
  'chapter',
  'page',
  'start_offset',
  'end_offset',
  'exact',
  'prefix',
  'suffix',
  'color',
  'style',
  'note',
  'tags',
  'created_at',
  'updated_at',
] as const

const WITH_BOOK = [...COLUMNS, 'book_slug', 'user_book_id'] as const

type Raw = CappedRaw<'highlights', (typeof COLUMNS)[number]>

type RawWithBook = CappedRaw<'highlights', (typeof WITH_BOOK)[number]>

const toRow = (highlight: Raw): HighlightRow => ({
  id: highlight.id,
  chapter: highlight.chapter,
  page: highlight.page,
  start: highlight.start_offset,
  end: highlight.end_offset,
  exact: highlight.exact,
  prefix: highlight.prefix,
  suffix: highlight.suffix,
  color: highlight.color,
  style: highlight.style,
  note: highlight.note,
  tags: highlight.tags,
  createdAt: highlight.created_at,
  updatedAt: highlight.updated_at,
})

/** A highlight with the book it is in. */
type HighlightWithBook = HighlightRow & { book: BookRef }

const toRowWithBook = (row: RawWithBook): HighlightWithBook => ({ ...toRow(row), book: bookOf(row) })

/** `'taken'` when the id given is another reader's or another book's highlight. */
export type CreateResult = Capped<HighlightRow> | 'taken'

export interface CreateOptions {
  /** Answers a highlight already at exactly the same place instead of making a second, when the new one has no `id`. */
  oncePerPlace?: boolean
}

export function createHighlight(
  pool: Pool,
  userId: number,
  book: BookRef,
  row: NewHighlight,
  limits: { perBook: number; perUser: number } = { perBook: MAX_HIGHLIGHTS_PER_BOOK, perUser: MAX_HIGHLIGHTS_PER_USER },
  { oncePerPlace = false }: CreateOptions = {},
): Promise<CreateResult> {
  return insertCapped(pool, userId, book, {
    table: 'highlights',
    id: row.id,
    limits,
    values: {
      chapter: row.chapter,
      page: row.page,
      start_offset: row.start,
      end_offset: row.end,
      exact: row.exact,
      prefix: row.prefix,
      suffix: row.suffix,
      color: row.color,
      style: row.style,
      note: row.note,
      ...(row.tags ? { tags: row.tags } : {}),
    },
    returning: COLUMNS,
    ...(oncePerPlace ? { same: ['chapter', 'page', 'start_offset', 'end_offset'] as const } : {}),
    toRow,
    afterCreate: (tx, made) => queueEvent(tx, userId, 'highlight.created', [made.id], slugOf(book)),
  })
}

export async function listForBook(db: Db, userId: number, book: BookRef): Promise<HighlightRow[]> {
  const rows = await db<Raw[]>`
    select ${db(COLUMNS)} from highlights
    where user_id = ${userId} and ${onBook(db, book)}
    order by created_at, id`
  return rows.map(toRow)
}

export async function getHighlight(db: Db, userId: number, id: string): Promise<HighlightWithBook | null> {
  if (!isHighlightId(id)) return null
  const [row] = await db<RawWithBook[]>`
    select ${db(WITH_BOOK)} from highlights where id = ${id} and user_id = ${userId}`
  return row ? toRowWithBook(row) : null
}

/** The reader's highlights among `ids`, each with its book, in no set order; ids that aren't theirs are left out. */
export async function highlightsById(db: Db, userId: number, ids: readonly string[]): Promise<HighlightWithBook[]> {
  const wanted = ids.filter(isHighlightId)
  if (!wanted.length) return []
  const rows = await db<RawWithBook[]>`
    select ${db(WITH_BOOK)} from highlights where id = any(${wanted}::uuid[]) and user_id = ${userId}`
  return rows.map(toRowWithBook)
}

/** A change to a highlight: what is left out stays as it is. */
export interface HighlightChange {
  color?: string
  style?: string
  note?: string | null
  tags?: readonly string[]
}

export async function updateHighlight(
  pool: Pool,
  userId: number,
  id: string,
  change: HighlightChange,
): Promise<HighlightWithBook | null> {
  const { color, style, note, tags } = change
  if (!isHighlightId(id)) return null
  if (color === undefined && style === undefined && note === undefined && tags === undefined) return null
  return pool.begin(async (tx): Promise<HighlightWithBook | null> => {
    const [row] = await tx<RawWithBook[]>`
      update highlights set
        color = coalesce(${color ?? null}, color),
        style = coalesce(${style ?? null}, style),
        note = ${note === undefined ? tx`note` : note},
        tags = ${tags === undefined ? tx`tags` : tx`${[...tags]}::text[]`},
        updated_at = now()
      where id = ${id} and user_id = ${userId}
      returning ${tx(WITH_BOOK)}`
    if (!row) return null
    await queueEvent(tx, userId, 'highlight.updated', [row.id], slugOf(bookOf(row)))
    return toRowWithBook(row)
  })
}

export async function deleteHighlight(pool: Pool, userId: number, id: string): Promise<boolean> {
  if (!isHighlightId(id)) return false
  return pool.begin(async (tx): Promise<boolean> => {
    const [row] = await tx<Pick<RawWithBook, 'book_slug' | 'user_book_id'>[]>`
      delete from highlights where id = ${id} and user_id = ${userId} returning book_slug, user_book_id`
    if (!row) return false
    await queueEvent(tx, userId, 'highlight.deleted', [id], slugOf(bookOf(row)))
    return true
  })
}

export async function deleteForBook(pool: Pool, userId: number, book: BookRef): Promise<number> {
  return pool.begin(async (tx): Promise<number> => {
    const rows = await tx<{ id: string }[]>`
      delete from highlights where user_id = ${userId} and ${onBook(tx, book)} returning id`
    const ids = rows.map((row) => row.id)
    if (ids.length) await queueEvent(tx, userId, 'highlight.deleted', ids, slugOf(book))
    return ids.length
  })
}

/** A row of a highlights page: the highlight, its book, and its `updated_at` to the microsecond, for the cursor. */
export type PagedHighlight = HighlightWithBook & { at: string }

type PagedRaw = RawWithBook & { at: string }

const toPaged = (row: PagedRaw): PagedHighlight => ({ ...toRowWithBook(row), at: row.at })

/** The rows after `cursor` in the order a page is walked, `updated_at` then `id`; every row when there is none. */
const afterCursor = (db: Db, cursor: PageCursor | null) =>
  cursor ? db`(updated_at, id) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)` : db`true`

/**
 * One page of the reader's highlights, oldest change first: ordered by `updated_at`, then `id`, so a client can sync
 * with `after` and walk the pages from a cursor. `after` is compared to the millisecond, as the API shows times, so
 * asking again with the newest time seen doesn't answer that highlight again. Answers up to `limit + 1` rows, so the
 * caller can tell there is more.
 */
export async function highlightsPage(
  db: Db,
  userId: number,
  {
    book,
    after,
    cursor,
    limit,
  }: { book: BookRef | null; after: string | null; cursor: PageCursor | null; limit: number },
): Promise<PagedHighlight[]> {
  const rows = await db<PagedRaw[]>`
    select ${db(WITH_BOOK)},
      to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from highlights
    where user_id = ${userId}
      and ${book ? onBook(db, book) : db`true`}
      and ${after ? db`date_trunc('milliseconds', updated_at) > ${after}::timestamptz` : db`true`}
      and ${afterCursor(db, cursor)}
    order by updated_at, id
    limit ${limit + 1}`
  return rows.map(toPaged)
}

/**
 * The reader's highlights changed after `cursor`, oldest change first, up to `limit`, leaving out any changed less than
 * `settleSeconds` before `now` (the database's clock when null). A write's `updated_at` is when its transaction began,
 * so one that commits late can carry a time before a highlight already sent; waiting until a change has settled keeps
 * it from slipping behind the cursor. `at` is `updated_at` to the microsecond, to store as the next cursor.
 */
export async function changedSince(
  db: Db,
  userId: number,
  {
    cursor,
    now,
    settleSeconds,
    limit,
  }: { cursor: PageCursor | null; now: Date | null; settleSeconds: number; limit: number },
): Promise<PagedHighlight[]> {
  const rows = await db<PagedRaw[]>`
    select ${db(WITH_BOOK)},
      to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from highlights
    where user_id = ${userId}
      and ${afterCursor(db, cursor)}
      and updated_at <= coalesce(${now}::timestamptz, now()) - make_interval(secs => ${settleSeconds})
    order by updated_at, id
    limit ${limit}`
  return rows.map(toPaged)
}

export interface BookSummary {
  book: BookRef
  highlights: number
  notes: number
  updatedAt: Date
}

export async function bookSummaries(db: Db, userId: number): Promise<BookSummary[]> {
  const rows = await db<
    {
      book_slug: string | null
      user_book_id: string | null
      highlights: string
      notes: string
      updated_at: Date
    }[]
  >`
    select book_slug, user_book_id, count(*) as highlights, count(note) as notes, max(updated_at) as updated_at
    from highlights
    where user_id = ${userId}
    group by book_slug, user_book_id
    order by max(updated_at) desc, book_slug, user_book_id`
  return rows.map((bookSummary) => ({
    book: bookOf(bookSummary),
    highlights: Number(bookSummary.highlights),
    notes: Number(bookSummary.notes),
    updatedAt: bookSummary.updated_at,
  }))
}

export interface SearchRow {
  id: string
  book: BookRef
  color: string
  style: string
  exact: string
  note: string | null
  tags: string[]
  updatedAt: Date
}

/**
 * Every highlight of the reader's that a search across books looks through, newest changed first, with the colour,
 * "has a note" and tag filters applied here. The words are matched in Node, which folds accents as the other searches
 * do.
 */
export async function listForSearch(
  db: Db,
  userId: number,
  { color, noted, tag }: { color?: string; noted?: true; tag?: string },
): Promise<SearchRow[]> {
  const rows = await db<
    {
      id: string
      book_slug: string | null
      user_book_id: string | null
      color: string
      style: string
      exact: string
      note: string | null
      tags: string[]
      updated_at: Date
    }[]
  >`
    select id, book_slug, user_book_id, color, style, exact, note, tags, updated_at
    from highlights
    where user_id = ${userId}
      ${color === undefined ? db`` : db`and color = ${color}`}
      ${noted ? db`and note is not null` : db``}
      ${tag === undefined ? db`` : db`and ${tag} = any(tags)`}
    order by updated_at desc, id`
  return rows.map((row) => ({
    id: row.id,
    book: bookOf(row),
    color: row.color,
    style: row.style,
    exact: row.exact,
    note: row.note,
    tags: row.tags,
    updatedAt: row.updated_at,
  }))
}

/** The reader's tags across every book, most used first, then by name, at most `MAX_TAGS_IN_USE`. */
export function tagsInUse(db: Db, userId: number): Promise<TagCount[]> {
  return db<TagCount[]>`
    select tag, count(*)::int as count
    from highlights, unnest(tags) as tag
    where user_id = ${userId}
    group by tag
    order by count desc, tag collate "C"
    limit ${MAX_TAGS_IN_USE}`
}
