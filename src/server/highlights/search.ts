import '@tanstack/react-start/server-only'
import { type HighlightColor, knownColor } from '~/shared/highlights/colors'
import { type HighlightFilter, matchesHighlight } from '~/shared/highlights/filter'
import { MAX_SEARCH_HITS } from '~/shared/highlights/limits'
import { type HighlightStyle, knownStyle } from '~/shared/highlights/styles'
import { labelRows } from '../books/book.ts'
import type { Db } from '../db.ts'
import { listForSearch } from './store.ts'

/** One highlight found by a search across books, with the book it is in. */
export interface HighlightHit {
  id: string
  color: HighlightColor
  style: HighlightStyle
  text: string
  note: string | null
  tags: string[]
  updatedAt: string
  book: { slug: string; title: string; author: string; removed: boolean }
}

/**
 * The reader's highlights in every book that match `filter`, newest changed first, at most `MAX_SEARCH_HITS`. A
 * private book that is gone or not ready drops out with its rows, so the cap counts only highlights the page can show.
 */
export async function searchEveryBook(
  db: Db,
  userId: number,
  filter: HighlightFilter,
): Promise<{ hits: HighlightHit[]; more: boolean }> {
  const rows = await listForSearch(db, userId, { color: filter.color, noted: filter.noted, tag: filter.tag })
  const matching = rows.filter((row) => matchesHighlight(filter, { ...row, text: row.exact }))
  const labelled = await labelRows(db, userId, matching, (row) => row.book)
  const hits = labelled.slice(0, MAX_SEARCH_HITS).map(
    ({ row, slug, label: { title, author, removed } }): HighlightHit => ({
      id: row.id,
      color: knownColor(row.color),
      style: knownStyle(row.style),
      text: row.exact,
      note: row.note,
      tags: row.tags,
      updatedAt: row.updatedAt.toISOString(),
      book: { slug, title, author, removed },
    }),
  )
  return { hits, more: labelled.length > MAX_SEARCH_HITS }
}
