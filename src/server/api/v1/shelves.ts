import '@tanstack/react-start/server-only'
import type { ApiPage, ApiRefusal, ApiShelf } from '../../../shared/api/v1.ts'
import { isBookSlug } from '../../../shared/content/book-slug.ts'
import {
  isSmartShelf,
  parseShelfChange,
  parseShelfCreate,
  type ShelfChangeInput,
  type ShelfCreateInput,
} from '../../../shared/shelves/contract.ts'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER, shelfNameKey } from '../../../shared/shelves/shelves.ts'
import { isUuid } from '../../../shared/uuid.ts'
import type { Db, Pool } from '../../db.ts'
import { catalogueBooks } from '../../repository.ts'
import { bookFor } from '../../shelves/actions.ts'
import { smartShelfPicker } from '../../shelves/smart-books.ts'
import {
  createShelf,
  deleteShelf,
  listShelves,
  renameShelf,
  type ShelfRow,
  setShelfBook,
  setShelfRules,
  shelfOf,
} from '../../shelves/store.ts'
import { toShelfViews } from '../../shelves/view.ts'
import { listedRuleBooks } from './books.ts'
import { apiRead, apiWrite, fail, reply } from './gate.ts'

/** The most a shelf's body may be: a name, or rules whose longest is an author. */
export const MAX_SHELF_BYTES = 2 * 1024

const NOT_FOUND: ApiRefusal = { error: 'not_found' }
const INVALID: ApiRefusal = { error: 'invalid' }
const DUPLICATE: ApiRefusal = { error: 'duplicate' }
const TOO_MANY_SHELVES: ApiRefusal = { error: 'quota', scope: 'shelves', max: MAX_SHELVES_PER_USER }
const TOO_MANY_BOOKS: ApiRefusal = { error: 'quota', scope: 'shelf_books', max: MAX_SHELF_BOOKS_PER_USER }

/**
 * Shelves as the API answers them, by name: a manual shelf with the books put on it, and a smart one with the books its
 * rules pick now from everything the books list holds. The library is read only when a shelf is smart.
 */
async function apiShelves(db: Db, userId: number, rows: readonly ShelfRow[]): Promise<ApiShelf[]> {
  const shelves = toShelfViews(rows, await catalogueBooks())
  const pick = shelves.some(isSmartShelf)
    ? await smartShelfPicker(db, userId, await listedRuleBooks(db, userId))
    : () => []
  return shelves.map(({ id, name, books, rules }) =>
    rules === null
      ? { id, name, kind: 'manual', books, rules }
      : { id, name, kind: 'smart', books: pick(rules).map((book) => book.slug), rules },
  )
}

async function apiShelf(db: Db, userId: number, row: ShelfRow): Promise<ApiShelf> {
  const [shelf] = await apiShelves(db, userId, [row])
  return shelf as ApiShelf
}

/** The reader's shelves by name. Not paged, since an account has at most 50; `next` is always null. */
export async function shelvesData(db: Db, userId: number): Promise<ApiPage<ApiShelf>> {
  return { items: await apiShelves(db, userId, await listShelves(db, userId)), next: null }
}

/** One of the reader's shelves, or null when it isn't theirs or isn't there. */
export async function shelfData(db: Db, userId: number, id: string): Promise<ApiShelf | null> {
  const row = isUuid(id) ? await shelfOf(db, userId, id) : null
  return row && apiShelf(db, userId, row)
}

/** Makes a manual shelf, with a book on it when one is named, or a smart shelf with its rules. */
export async function addShelf(db: Pool, userId: number, input: ShelfCreateInput): Promise<ApiShelf | ApiRefusal> {
  const book = input.book === null ? null : bookFor(input.book, await catalogueBooks())
  if (input.book !== null && !book) return NOT_FOUND
  const name = { name: input.name, key: shelfNameKey(input.name) }
  const made = await createShelf(db, userId, name, book, input.rules)
  if (made === 'limit-shelves') return TOO_MANY_SHELVES
  if (made === 'limit-books') return TOO_MANY_BOOKS
  if (made === 'duplicate') return DUPLICATE
  if (made === 'missing') return NOT_FOUND
  return apiShelf(db, userId, made)
}

export type ShelfEdit = Exclude<ShelfChangeInput, { kind: 'delete' }>

/** Renames a shelf, or gives a smart shelf other rules. */
export async function changeShelf(
  db: Db,
  userId: number,
  id: string,
  input: ShelfEdit,
): Promise<ApiShelf | ApiRefusal> {
  const changed =
    input.kind === 'rules'
      ? await setShelfRules(db, userId, id, input.rules)
      : await renameShelf(db, userId, id, { name: input.name, key: shelfNameKey(input.name) })
  if (changed === 'missing') return NOT_FOUND
  if (changed === 'duplicate') return DUPLICATE
  if (changed === 'manual') return INVALID
  return apiShelf(db, userId, changed)
}

/** Puts a book on a manual shelf (`on`) or takes it off, and answers the shelf; doing either twice changes nothing. */
export async function putShelfBook(
  db: Pool,
  userId: number,
  id: string,
  slug: string,
  on: boolean,
): Promise<ApiShelf | ApiRefusal> {
  const book = isBookSlug(slug) ? bookFor(slug, await catalogueBooks()) : null
  if (!book) return NOT_FOUND
  const changed = await setShelfBook(db, userId, id, book, on)
  if (changed === 'missing') return NOT_FOUND
  if (changed === 'limit-books') return TOO_MANY_BOOKS
  if (changed === 'smart') return INVALID
  return apiShelf(db, userId, changed)
}

export const handleApiShelves = (request: Request) =>
  apiRead(request, 'api shelves', async ({ session, db }) => shelvesData(db, session.userId))

export const handleApiShelf = (request: Request, id: string) =>
  apiRead(
    request,
    'api shelf',
    async ({ session, db }) => (await shelfData(db, session.userId, id)) ?? fail(404, 'not_found'),
  )

export const handleApiShelfCreate = (request: Request) =>
  apiWrite(
    request,
    { log: 'api shelf create', body: MAX_SHELF_BYTES, parse: parseShelfCreate },
    async ({ session, db, input }) => reply(201, await addShelf(db, session.userId, input)),
  )

/** A rename or new rules: deleting is `DELETE`'s, not a body's. */
function parseShelfEdit(value: unknown): ShelfEdit | null {
  const change = parseShelfChange(value)
  return change?.kind === 'delete' ? null : change
}

export const handleApiShelfChange = (request: Request, id: string) =>
  apiWrite(
    request,
    { log: 'api shelf change', body: MAX_SHELF_BYTES, parse: parseShelfEdit },
    async ({ session, db, input }) => changeShelf(db, session.userId, id, input),
  )

export const handleApiShelfDelete = (request: Request, id: string) =>
  apiWrite(request, { log: 'api shelf delete', body: 'none' }, async ({ session, db }) =>
    (await deleteShelf(db, session.userId, id)) === true ? { deleted: true } : NOT_FOUND,
  )

export const handleApiShelfBook = (request: Request, id: string, book: string, on: boolean) =>
  apiWrite(request, { log: 'api shelf book', body: 'none' }, async ({ session, db }) =>
    putShelfBook(db, session.userId, id, book, on),
  )
