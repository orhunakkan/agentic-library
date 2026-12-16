import '@tanstack/react-start/server-only'
import type { ApiRefusal } from '../../shared/api/v1.ts'
import { contextAt } from '../../shared/highlights/anchor.ts'
import type { HighlightColor } from '../../shared/highlights/colors.ts'
import { findPassage } from '../../shared/highlights/find-passage.ts'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER, MAX_PASSAGE } from '../../shared/highlights/limits.ts'
import type { HighlightStyle } from '../../shared/highlights/styles.ts'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { openTextBook } from '../books/book.ts'
import { type BookRef, slugOf } from '../books/ref.ts'
import { getConfig } from '../config.ts'
import type { Pool } from '../db.ts'
import { scheduleReadwisePush } from '../readwise/schedule.ts'
import { nudgeWebhooks } from '../webhooks/schedule.ts'
import {
  type CreateOptions,
  createHighlight,
  deleteHighlight,
  getHighlight,
  type HighlightChange,
  type NewHighlight,
  updateHighlight,
} from './store.ts'

/**
 * Every write of one highlight, from the reader and from the public API, so neither can forget what follows it: the
 * store queues the webhooks in its transaction, and then Readwise and the webhooks' sender are told.
 */

export async function makeHighlight(
  db: Pool,
  userId: number,
  book: BookRef,
  highlight: NewHighlight,
  options?: CreateOptions,
) {
  const result = await createHighlight(db, userId, book, highlight, undefined, options)
  if (typeof result !== 'string' && result.created) {
    scheduleReadwisePush(userId)
    nudgeWebhooks()
  }
  return result
}

/** Changes the reader's highlight, answering it with its book, or null when it isn't theirs. */
export async function changeHighlight(db: Pool, userId: number, id: string, change: HighlightChange) {
  const row = await updateHighlight(db, userId, id, change)
  if (row) {
    scheduleReadwisePush(userId)
    nudgeWebhooks()
  }
  return row
}

/** Deletes the reader's highlight; false when it isn't theirs. */
export async function removeHighlight(db: Pool, userId: number, id: string): Promise<boolean> {
  const deleted = await deleteHighlight(db, userId, id)
  if (deleted) nudgeWebhooks()
  return deleted
}

/** A highlight to make from a book and its words, for a caller with no offsets. */
export interface PassageInput {
  book: string
  text: string
  /** The book's words directly before and after the passage, to tell it from another of the same. */
  before?: string
  after?: string
  color: HighlightColor
  style: HighlightStyle
  note: string | null
  tags: string[]
  /** An id the caller chose, so the same highlight sent again is the one already made. */
  id?: string
}

/**
 * Makes a highlight of a passage found by its words (`findPassage`), in the book's own wording. One that is already
 * there is answered as it stands: the one with the caller's `id`, whatever its text now, or without an `id` the one at
 * exactly the same place.
 */
export async function saveHighlight(
  db: Pool,
  userId: number,
  { book: slug, text, before, after, color, style, note, tags, id }: PassageInput,
): Promise<{ id: string; created: boolean } | ApiRefusal> {
  const own = id === undefined ? null : await getHighlight(db, userId, id)
  if (own) return slugOf(own.book) === slug ? { id: own.id, created: false } : { error: 'conflict' }
  const book = await openTextBook(db, userId, slug)
  if (!book) return { error: 'not_found' }
  const pages = await book.pages()
  const passage = findPassage(pages, text, { before, after })
  if ('none' in passage) return { error: 'passage_not_found' }
  if ('many' in passage) {
    const { appOrigin } = getConfig()
    return {
      error: 'passage_ambiguous',
      matches: passage.many.flatMap((match) => {
        const page = pages[match.pageIndex]
        if (!page) return []
        const { chapterTitle, label, href } = page
        return [{ before: match.before, after: match.after, chapterTitle, label, url: `${appOrigin}${href}` }]
      }),
    }
  }
  const { pageIndex, start, end } = passage.found
  const page = pages[pageIndex]
  if (!page) return { error: 'passage_not_found' }
  const context = contextAt(page.text, start, end)
  /** The book may space the same words out further than the text given did. */
  if (codePointCount(context.exact) > MAX_PASSAGE) return { error: 'invalid' }
  const place = { chapter: page.chapterSlug, page: page.page, start, end, ...context }
  const made = await makeHighlight(
    db,
    userId,
    book.ref,
    { id, ...place, color, style, note, tags },
    { oncePerPlace: true },
  )
  if (made === 'missing') return { error: 'not_found' }
  if (made === 'taken') return { error: 'conflict' }
  if (made === 'limit-book') return { error: 'quota', scope: 'book', max: MAX_HIGHLIGHTS_PER_BOOK }
  if (made === 'limit-user') return { error: 'quota', scope: 'user', max: MAX_HIGHLIGHTS_PER_USER }
  return { id: made.row.id, created: made.created }
}
