import '@tanstack/react-start/server-only'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER, shelfNameKey } from '~/shared/shelves/shelves'
import { parseSmartRules, type SmartRules } from '~/shared/shelves/smart-rules'
import { isUuid } from '../../shared/uuid.ts'
import { onBook, onReadableBook, ownedRefs, ownsBook } from '../books/book.ts'
import { type BookRef, bookOf, slugOf } from '../books/ref.ts'
import { type Db, isUniqueViolation, type Pool } from '../db.ts'

export interface ShelfRow {
  id: string
  name: string
  books: BookRef[]
  /** A smart shelf's rules, `{}` (matching nothing) when the stored ones can no longer be read; null for a manual one. */
  rules: SmartRules | null
}

export interface ShelfName {
  name: string
  key: string
}

interface RawShelf {
  id: string
  name: string
  rules: unknown
}

interface RawBook {
  shelf_id: string
  book_slug: string | null
  user_book_id: string | null
}

const NAME_KEY_CONSTRAINT = 'shelves_user_id_name_key_key'

function bookRows(db: Db, userId: number, shelfId: string | null) {
  return db<RawBook[]>`
    select sb.shelf_id, sb.book_slug, sb.user_book_id
    from shelf_books sb
    where sb.user_id = ${userId}
      ${shelfId === null ? db`` : db`and sb.shelf_id = ${shelfId}`}
      and ${onReadableBook(db, userId, 'sb')}
    order by sb.added_at desc, sb.book_slug, sb.user_book_id`
}

const rulesOf = (stored: unknown): SmartRules | null => (stored === null ? null : (parseSmartRules(stored) ?? {}))

function withBooks(shelves: readonly RawShelf[], rows: readonly RawBook[]): ShelfRow[] {
  const books = Map.groupBy(rows, (row) => row.shelf_id)
  return shelves.map((shelf) => ({
    id: shelf.id,
    name: shelf.name,
    books: books.get(shelf.id)?.map(bookOf) ?? [],
    rules: rulesOf(shelf.rules),
  }))
}

export async function listShelves(db: Db, userId: number): Promise<ShelfRow[]> {
  const [shelves, rows] = await Promise.all([
    db<RawShelf[]>`select id, name, rules from shelves where user_id = ${userId}`,
    bookRows(db, userId, null),
  ])
  return withBooks(shelves, rows)
}

/** One of the reader's shelves with its books, as `listShelves` gives it; null when it isn't theirs. */
export async function shelfOf(db: Db, userId: number, id: string): Promise<ShelfRow | null> {
  const [shelf] = await db<RawShelf[]>`select id, name, rules from shelves where id = ${id} and user_id = ${userId}`
  if (!shelf) return null
  const [row] = withBooks([shelf], await bookRows(db, userId, id))
  return row ?? null
}

async function shelfBookCount(db: Db, userId: number): Promise<number> {
  const [row] = await db<{ n: string }[]>`select count(*) as n from shelf_books where user_id = ${userId}`
  return Number(row?.n ?? 0)
}

export type CreateResult = ShelfRow | 'limit-shelves' | 'duplicate' | 'missing' | 'limit-books'

/** Makes a manual shelf, with `book` on it when given, or a smart shelf when `rules` are given. */
export function createShelf(
  pool: Pool,
  userId: number,
  name: ShelfName,
  book: BookRef | null,
  rules: SmartRules | null = null,
): Promise<CreateResult> {
  return pool.begin(async (tx): Promise<CreateResult> => {
    await tx`select id from users where id = ${userId} for update`
    const [count] = await tx<{ n: string }[]>`select count(*) as n from shelves where user_id = ${userId}`
    if (Number(count?.n ?? 0) >= MAX_SHELVES_PER_USER) return 'limit-shelves'
    if (book) {
      if (!(await ownsBook(tx, userId, book))) return 'missing'
      if ((await shelfBookCount(tx, userId)) >= MAX_SHELF_BOOKS_PER_USER) return 'limit-books'
    }
    const [shelf] = await tx<RawShelf[]>`
      insert into shelves (user_id, name, name_key, rules)
      values (${userId}, ${name.name}, ${name.key}, ${rules === null ? null : tx.json(rules)})
      on conflict (user_id, name_key) do nothing
      returning id, name`
    if (!shelf) return 'duplicate'
    if (!book) return { id: shelf.id, name: shelf.name, books: [], rules }
    await tx`
      insert into shelf_books (shelf_id, user_id, book_slug, user_book_id)
      values (${shelf.id}, ${userId}, ${book.slug}, ${book.userBookId})`
    return { id: shelf.id, name: shelf.name, books: [book], rules: null }
  })
}

export async function renameShelf(
  db: Db,
  userId: number,
  id: string,
  name: ShelfName,
): Promise<ShelfRow | 'missing' | 'duplicate'> {
  if (!isUuid(id)) return 'missing'
  try {
    const [renamed] = await db`
      update shelves set name = ${name.name}, name_key = ${name.key}
      where id = ${id} and user_id = ${userId}
      returning id`
    if (!renamed) return 'missing'
  } catch (error) {
    if (isUniqueViolation(error, NAME_KEY_CONSTRAINT)) return 'duplicate'
    throw error
  }
  return (await shelfOf(db, userId, id)) ?? 'missing'
}

/**
 * Changes a smart shelf's rules. A shelf's kind is fixed when it is made, so a manual shelf answers `'manual'` and
 * keeps having none.
 */
export async function setShelfRules(
  db: Db,
  userId: number,
  id: string,
  rules: SmartRules,
): Promise<ShelfRow | 'missing' | 'manual'> {
  if (!isUuid(id)) return 'missing'
  const [changed] = await db<RawShelf[]>`
    update shelves set rules = ${db.json(rules)}
    where id = ${id} and user_id = ${userId} and rules is not null
    returning id, name, rules`
  if (changed) return { id: changed.id, name: changed.name, books: [], rules: rulesOf(changed.rules) }
  const [manual] = await db`select 1 from shelves where id = ${id} and user_id = ${userId}`
  return manual ? 'manual' : 'missing'
}

export async function deleteShelf(db: Db, userId: number, id: string): Promise<true | 'missing'> {
  if (!isUuid(id)) return 'missing'
  const result = await db`delete from shelves where id = ${id} and user_id = ${userId}`
  return result.count > 0 ? true : 'missing'
}

/** Deletes a shelf unless something is on it by now. The reader's lock keeps a book from being put on it meanwhile. */
export async function deleteEmptyShelf(pool: Pool, userId: number, id: string): Promise<void> {
  await pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    await tx`
      delete from shelves where id = ${id} and user_id = ${userId}
        and not exists (select 1 from shelf_books where shelf_id = ${id})`
  })
}

/**
 * Takes the reader's lock, which every change that puts books on their shelves holds to the end of its transaction, and
 * answers whether their shelf `id` is manual or smart: 'missing' when they have no such shelf.
 */
async function lockShelf(tx: Db, userId: number, id: string): Promise<'manual' | 'smart' | 'missing'> {
  await tx`select id from users where id = ${userId} for update`
  const [shelf] = await tx<{ smart: boolean }[]>`
    select rules is not null as smart from shelves where id = ${id} and user_id = ${userId}`
  if (!shelf) return 'missing'
  return shelf.smart ? 'smart' : 'manual'
}

/** Puts a book on a locked manual shelf, claiming any model-filed entry as the reader's own choice. */
async function putShelfBook(
  tx: Db,
  userId: number,
  id: string,
  book: BookRef,
): Promise<'ok' | 'missing' | 'limit-books'> {
  if (!(await ownsBook(tx, userId, book))) return 'missing'
  const [already] = await tx`
    update shelf_books set filed_by_model = false
    where shelf_id = ${id} and user_id = ${userId} and ${onBook(tx, book)}
    returning 1`
  if (already) return 'ok'
  if ((await shelfBookCount(tx, userId)) >= MAX_SHELF_BOOKS_PER_USER) return 'limit-books'
  await tx`
    insert into shelf_books (shelf_id, user_id, book_slug, user_book_id)
    values (${id}, ${userId}, ${book.slug}, ${book.userBookId})
    on conflict do nothing`
  return 'ok'
}

/** Puts a book on a manual shelf or takes it off. One the reader's model had put there is, once put on, their own choice. */
export function setShelfBook(
  pool: Pool,
  userId: number,
  id: string,
  book: BookRef,
  on: boolean,
): Promise<ShelfRow | 'missing' | 'limit-books' | 'smart'> {
  if (!isUuid(id)) return Promise.resolve('missing')
  return pool.begin(async (tx): Promise<ShelfRow | 'missing' | 'limit-books' | 'smart'> => {
    const kind = await lockShelf(tx, userId, id)
    if (kind !== 'manual') return kind
    if (on) {
      const put = await putShelfBook(tx, userId, id, book)
      if (put !== 'ok') return put
    } else {
      await tx`delete from shelf_books where shelf_id = ${id} and user_id = ${userId} and ${onBook(tx, book)}`
    }
    return (await shelfOf(tx, userId, id)) ?? 'missing'
  })
}

/**
 * Puts several books on a manual shelf at once. Books that aren't the reader's or are already on it are skipped, and
 * when the rest don't all fit under the limit, none is added. As with `setShelfBook`, all are then the reader's choice.
 */
export function addShelfBooks(
  pool: Pool,
  userId: number,
  id: string,
  books: readonly BookRef[],
): Promise<{ added: number; skipped: number } | 'missing' | 'smart' | 'limit-books'> {
  if (!isUuid(id)) return Promise.resolve('missing')
  return pool.begin(async (tx): Promise<{ added: number; skipped: number } | 'missing' | 'smart' | 'limit-books'> => {
    const kind = await lockShelf(tx, userId, id)
    if (kind !== 'manual') return kind
    const rows = await tx<RawBook[]>`
      select shelf_id, book_slug, user_book_id from shelf_books where shelf_id = ${id} and user_id = ${userId}`
    const already = new Set(rows.map((row) => slugOf(bookOf(row))))
    const adding = (await ownedRefs(tx, userId, books)).filter((book) => !already.has(slugOf(book)))
    if (adding.length > 0) {
      if ((await shelfBookCount(tx, userId)) + adding.length > MAX_SHELF_BOOKS_PER_USER) return 'limit-books'
      await tx`
        insert into shelf_books ${tx(
          adding.map((book) => ({
            shelf_id: id,
            user_id: userId,
            book_slug: book.slug,
            user_book_id: book.userBookId,
          })),
        )}`
    }
    const chosen = books.flatMap((book) => book.userBookId ?? [])
    await tx`
      update shelf_books set filed_by_model = false
      where shelf_id = ${id} and user_id = ${userId} and filed_by_model and user_book_id = any(${chosen}::uuid[])`
    return { added: adding.length, skipped: books.length - adding.length }
  })
}

/**
 * Puts a book on the manual shelves with these names that the reader has, marked as their model's doing, and answers
 * the names whose shelf it is now on. One it was on already stays as it was. It makes no shelf, and at the limit it
 * adds no more. The caller holds the reader's row and has checked that the book is theirs.
 */
export async function shelveByModel(
  tx: Db,
  userId: number,
  book: BookRef,
  names: readonly string[],
): Promise<string[]> {
  /** Held, so a shelf being deleted is gone by now or waits. */
  const shelves = await tx<{ id: string; name_key: string }[]>`
    select id, name_key from shelves
    where user_id = ${userId} and rules is null and name_key = any(${names.map(shelfNameKey)}::text[])
    for key share`
  const on = await tx<{ shelf_id: string }[]>`
    select shelf_id from shelf_books where user_id = ${userId} and ${onBook(tx, book)}`
  const shelfByKey = new Map(shelves.map((shelf) => [shelf.name_key, shelf.id]))
  const existing = new Set(on.map((row) => row.shelf_id))
  let room = MAX_SHELF_BOOKS_PER_USER - (await shelfBookCount(tx, userId))
  const shelved: string[] = []
  for (const name of names) {
    const shelfId = shelfByKey.get(shelfNameKey(name))
    if (!shelfId) continue
    if (existing.has(shelfId)) {
      shelved.push(name)
      continue
    }
    if (room <= 0) continue
    room--
    await tx`
      insert into shelf_books (shelf_id, user_id, book_slug, user_book_id, filed_by_model)
      values (${shelfId}, ${userId}, ${book.slug}, ${book.userBookId}, true)
      on conflict do nothing`
    shelved.push(name)
  }
  return shelved
}
