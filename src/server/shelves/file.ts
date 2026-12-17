import '@tanstack/react-start/server-only'
import { isSmartShelf } from '../../shared/shelves/contract.ts'
import { shelfNameKey } from '../../shared/shelves/shelves.ts'
import type { BookRef } from '../books/ref.ts'
import type { Pool } from '../db.ts'
import { addShelfBooks, createShelf, deleteEmptyShelf, listShelves } from './store.ts'

/** `changed` when the shelf kept being made or deleted while it was looked up and used. */
export type Filed = { added: number } | 'smart-shelf' | 'limit-shelves' | 'limit-books' | 'changed'

async function fileOnce(db: Pool, userId: number, books: readonly BookRef[], name: string): Promise<Filed> {
  const key = shelfNameKey(name)
  const shelf = (await listShelves(db, userId)).find((one) => shelfNameKey(one.name) === key)
  if (shelf && isSmartShelf(shelf)) return 'smart-shelf'
  const target = shelf ?? (await createShelf(db, userId, { name, key }, null))
  if (typeof target === 'string') return target === 'limit-shelves' ? target : 'changed'
  const filed = await addShelfBooks(db, userId, target.id, books)
  if (typeof filed !== 'string' && filed.added > 0) return { added: filed.added }
  if (!shelf) await deleteEmptyShelf(db, userId, target.id)
  if (typeof filed !== 'string') return { added: 0 }
  return filed === 'limit-books' ? filed : 'changed'
}

/**
 * Puts books on the reader's manual shelf of this name, or on one it makes, and answers how many weren't on it yet. The
 * shelf is looked up by name now, as the reader may have made, renamed or deleted one since it was suggested. One made
 * for books that then couldn't be added is deleted again. When the shelf changes in between, as with a button pressed
 * twice, it tries once more.
 */
export async function fileOnShelf(db: Pool, userId: number, books: readonly BookRef[], name: string): Promise<Filed> {
  const filed = await fileOnce(db, userId, books, name)
  return filed === 'changed' ? fileOnce(db, userId, books, name) : filed
}
