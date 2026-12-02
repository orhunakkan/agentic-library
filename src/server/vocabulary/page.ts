import '@tanstack/react-start/server-only'
import type { BookVocabulary, WordBookSummary } from '~/shared/vocabulary/contract'
import { sessionForRequest } from '../auth.ts'
import { labelRows, openTextBook } from '../books/book.ts'
import { getDb } from '../db.ts'
import { bookWords, getSaveWords, wordBooks } from './store.ts'
import { toWordView } from './view.ts'

export type VocabularyBooksState =
  | { kind: 'signed_out' }
  | { kind: 'all'; books: WordBookSummary[]; saveWords: boolean }

export type BookVocabularyState = { kind: 'signed_out' } | { kind: 'not_found' } | ({ kind: 'book' } & BookVocabulary)

export async function vocabularyBooksState(request: Request): Promise<VocabularyBooksState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  const db = getDb()
  const [rows, saveWords] = await Promise.all([wordBooks(db, session.userId), getSaveWords(db, session.userId)])
  const books = await labelRows(db, session.userId, rows, (b) => b.book)
  return {
    kind: 'all',
    saveWords,
    books: books.map(({ row: book, slug, label }) => ({
      slug,
      title: label.title,
      removed: label.removed,
      words: book.words,
      activeAt: book.activeAt.toISOString(),
    })),
  }
}

export async function bookVocabularyState(request: Request, slug: string): Promise<BookVocabularyState> {
  const session = await sessionForRequest(request)
  if (!session) return { kind: 'signed_out' }
  const db = getDb()
  const book = await openTextBook(db, session.userId, slug)
  if (!book) return { kind: 'not_found' }
  const [words, pages] = await Promise.all([bookWords(db, session.userId, book.ref), book.pages()])
  return {
    kind: 'book',
    book: { slug, title: book.title, href: book.href, language: book.language },
    words: words.map((w) => toWordView(w, pages)),
  }
}
