import '@tanstack/react-start/server-only'
import { bookDirection, isVertical } from '../../shared/content/direction.ts'
import { loadBookImages } from '../book-images/store.ts'
import type { Db } from '../db.ts'
import { loadWholeBook } from '../user-books.ts'
import { bookCoverImage } from './cover.ts'
import type { EpubSource } from './epub.ts'

/**
 * What an EPUB of a book is built from: its details, stored pages, pictures and cover. Null for an audiobook, a book
 * still uploading, or anyone else's book.
 */
export async function loadEpubSource(db: Db, userId: number, bookId: string): Promise<EpubSource | null> {
  const book = await loadWholeBook(db, userId, bookId)
  if (!book) return null
  const [images, cover] = await Promise.all([
    loadBookImages(db, userId, bookId),
    bookCoverImage(db, userId, { id: bookId, title: book.title, author: book.author }),
  ])
  const vertical = isVertical(book)
  return {
    id: bookId,
    title: book.title,
    author: book.author,
    language: book.language,
    direction: vertical ? 'ltr' : bookDirection(book.language, book.textDirection),
    vertical,
    description: book.details.description,
    isbn: book.details.isbn,
    publisher: book.details.publisher,
    publishedYear: book.details.publishedYear,
    articleUrl: book.articleUrl,
    chapters: book.chapters.map((chapter) => ({ title: chapter.title, pages: chapter.pages })),
    images: new Map(images.map((image) => [image.n, { mediaType: image.mediaType, bytes: image.bytes }])),
    cover,
  }
}
