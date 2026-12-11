import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { isSmartShelf, type ShelfView } from '~/shared/shelves/contract'
import { byShelfName, MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER, shelfNameKey } from '~/shared/shelves/shelves'
import type { ShelfProblem } from './shelves-client'

export const sortShelves = <S extends ShelfView>(shelves: readonly S[]): S[] => [...shelves].sort(byShelfName)

/** The shelf with the book put first on it, without a second copy, or taken off. */
export function withBook(shelf: ShelfView, slug: string, on: boolean): ShelfView {
  const rest = shelf.books.filter((b) => b !== slug)
  return { ...shelf, books: on ? [slug, ...rest] : rest }
}

export function findByName<S extends ShelfView>(shelves: readonly S[], name: string): S | undefined {
  const key = shelfNameKey(name)
  return key ? shelves.find((s) => shelfNameKey(s.name) === key) : undefined
}

export type ShelfButton = { kind: 'none' } | { kind: 'one'; name: string } | { kind: 'many'; count: number }

/** What the book page's shelf button says: the manual shelves the book is on. A smart shelf lists books by its rules. */
export function shelfButton(shelves: readonly ShelfView[] | null, slug: string): ShelfButton {
  const on = (shelves ?? []).filter((s) => !isSmartShelf(s) && s.books.includes(slug))
  if (on.length === 0) return { kind: 'none' }
  if (on.length === 1) return { kind: 'one', name: (on[0] as ShelfView).name }
  return { kind: 'many', count: on.length }
}

export function problemMessage(
  problem: ShelfProblem,
  context: { name?: string; book?: boolean } = {},
): MessageDescriptor {
  const { name } = context
  switch (problem) {
    case 'duplicate':
      return name ? msg`You already have a shelf called “${name}”.` : msg`You already have a shelf by that name.`
    case 'limit_shelves':
      return msg`You can have up to ${plural(MAX_SHELVES_PER_USER, { other: '# shelves' })}.`
    case 'limit_books':
      return msg`Your shelves can hold up to ${plural(MAX_SHELF_BOOKS_PER_USER, { other: '# books' })} in all.`
    case 'not_found':
      return context.book ? msg`This book is no longer available.` : msg`That shelf was deleted on another device.`
    case 'signed_out':
      return msg`Your session ended.`
    default:
      return msg`Couldn’t save that. Try again.`
  }
}
