import '@tanstack/react-start/server-only'
import type { ShelfView } from '~/shared/shelves/contract'
import { byShelfName } from '~/shared/shelves/shelves'
import { slugOf } from '../books/ref.ts'
import type { ShelfRow } from './store.ts'

export type Catalogue = { has(slug: string): boolean }

export function toShelfView(row: ShelfRow, catalogueSlugs: Catalogue): ShelfView {
  return {
    id: row.id,
    name: row.name,
    books: row.books.filter((b) => b.slug === null || catalogueSlugs.has(b.slug)).map(slugOf),
    rules: row.rules,
  }
}

export function toShelfViews(rows: readonly ShelfRow[], catalogueSlugs: Catalogue): ShelfView[] {
  return rows.map((row) => toShelfView(row, catalogueSlugs)).sort(byShelfName)
}
