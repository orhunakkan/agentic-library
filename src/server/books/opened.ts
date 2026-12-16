import '@tanstack/react-start/server-only'
import type { BookPage } from '~/shared/highlights/page-text'
import type { Db } from '../db.ts'
import { labelsFor, openTextBook } from './book.ts'
import { type BookRef, slugOf } from './ref.ts'

/** A book a list of rows names: its title and author, and its pages, or null when the reader can no longer open it. */
export interface OpenedPages {
  title: string
  author: string
  pages: readonly BookPage[] | null
}

/**
 * The books some rows name, by slug, each opened once: for resolving a page of highlights or cards to the pages they
 * sit on. A book the reader can no longer open keeps the title its label gives. `books` holds the ones opened already,
 * for a caller that asks more than once for one reader.
 */
export async function openedPages(
  db: Db,
  userId: number,
  refs: readonly BookRef[],
  books = new Map<string, OpenedPages>(),
): Promise<Map<string, OpenedPages>> {
  const gone: BookRef[] = []
  for (const ref of refs) {
    const slug = slugOf(ref)
    if (books.has(slug)) continue
    const book = await openTextBook(db, userId, slug)
    if (book) books.set(slug, { title: book.title, author: book.author, pages: await book.pages() })
    else {
      books.set(slug, { title: '', author: '', pages: null })
      gone.push(ref)
    }
  }
  if (gone.length) {
    const labels = await labelsFor(db, userId, gone)
    for (const ref of gone) {
      const label = labels.get(slugOf(ref))
      books.set(slugOf(ref), { title: label?.title ?? '', author: label?.author ?? '', pages: null })
    }
  }
  return books
}
