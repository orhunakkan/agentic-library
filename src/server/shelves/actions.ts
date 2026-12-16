import '@tanstack/react-start/server-only'

import {
  SHELF_CREATE,
  type ShelfAnswer,
  type ShelfErrorAnswer,
  type ShelfErrorCode,
  type ShelvesState,
  shelfBook,
  shelfChange,
} from '~/shared/shelves/contract'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER, shelfNameKey } from '~/shared/shelves/shelves'
import { isUuid } from '../../shared/uuid.ts'
import { type BookRef, refFor } from '../books/ref.ts'
import { catalogueBooks } from '../repository.ts'
import { type Answered, signedInEndpoints, signedInRead } from '../signed-in.ts'
import {
  createShelf,
  deleteShelf,
  listShelves,
  renameShelf,
  type ShelfRow,
  setShelfBook,
  setShelfRules,
} from './store.ts'
import { type Catalogue, toShelfView, toShelfViews } from './view.ts'

/**
 * These three addresses are the app's own, and answer a write token too, as they did before the public API had shelves.
 * New scripts use /api/v1/shelves (`../api/v1/shelves.ts`), which the OpenAPI document describes; these stay as they are
 * for the app and for older scripts.
 */

const MAX_BODY_BYTES = 2 * 1024

const shelves = signedInEndpoints<ShelfErrorCode, ShelfErrorAnswer>({
  via: 'api',
  scope: 'write',
  maxBytes: MAX_BODY_BYTES,
})
const { fail } = shelves

const LIMIT_SHELVES = () => fail(409, 'quota', { scope: 'shelves', max: MAX_SHELVES_PER_USER })
const LIMIT_BOOKS = () => fail(409, 'quota', { scope: 'shelf_books', max: MAX_SHELF_BOOKS_PER_USER })

const shelfId = (id: string) => () => (isUuid(id) ? undefined : fail(404, 'not_found'))

/** The book a slug names, or null for a catalogue book that isn't in the catalogue. */
export function bookFor(slug: string, slugs: Catalogue): BookRef | null {
  const ref = refFor(slug)
  return ref.slug !== null && !slugs.has(ref.slug) ? null : ref
}

const answer = (status: number, row: ShelfRow, slugs: Catalogue): Answered<ShelfAnswer> => ({
  status,
  answer: { shelf: toShelfView(row, slugs) },
})

export const handleShelfCreate = (request: Request) =>
  shelves.serve(SHELF_CREATE, request, { log: 'shelf create' }, async ({ session, db, input }) => {
    const slugs = await catalogueBooks()
    const book = input.book === null ? null : bookFor(input.book, slugs)
    if (input.book !== null && !book) return fail(404, 'not_found')
    const name = { name: input.name, key: shelfNameKey(input.name) }
    const result = await createShelf(db, session.userId, name, book, input.rules)
    if (result === 'limit-shelves') return LIMIT_SHELVES()
    if (result === 'limit-books') return LIMIT_BOOKS()
    if (result === 'duplicate') return fail(409, 'duplicate')
    if (result === 'missing') return fail(404, 'not_found')
    return answer(201, result, slugs)
  })

export const handleShelfChange = (request: Request, id: string) =>
  shelves.serve(
    shelfChange(id),
    request,
    { log: 'shelf change', before: shelfId(id) },
    async ({ session, db, input }) => {
      const { userId } = session
      if (input.kind === 'delete') {
        return (await deleteShelf(db, userId, id)) === true
          ? { status: 200, answer: { deleted: true } as const }
          : fail(404, 'not_found')
      }
      const result =
        input.kind === 'rules'
          ? await setShelfRules(db, userId, id, input.rules)
          : await renameShelf(db, userId, id, { name: input.name, key: shelfNameKey(input.name) })
      if (result === 'missing') return fail(404, 'not_found')
      if (result === 'duplicate') return fail(409, 'duplicate')
      if (result === 'manual') return fail(400, 'invalid')
      return answer(200, result, await catalogueBooks())
    },
  )

export const handleShelfBook = (request: Request, id: string) =>
  shelves.serve(shelfBook(id), request, { log: 'shelf book', before: shelfId(id) }, async ({ session, db, input }) => {
    const slugs = await catalogueBooks()
    const book = bookFor(input.book, slugs)
    if (!book) return fail(404, 'not_found')
    const result = await setShelfBook(db, session.userId, id, book, input.on)
    if (result === 'missing') return fail(404, 'not_found')
    if (result === 'limit-books') return LIMIT_BOOKS()
    if (result === 'smart') return fail(400, 'invalid')
    return answer(200, result, slugs)
  })

export const shelvesState = (request: Request): Promise<ShelvesState> =>
  signedInRead(request, 'shelves', async ({ session, db }) => {
    const [rows, slugs] = await Promise.all([listShelves(db, session.userId), catalogueBooks()])
    return { state: 'ready', shelves: toShelfViews(rows, slugs) }
  })
