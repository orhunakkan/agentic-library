import '@tanstack/react-start/server-only'
import { cataloguePlayerBook } from '~/shared/content/book-page'
import type { TextDirection } from '~/shared/content/direction'
import { type PrivateCoverMeta, privatePlayerBook, privateReaderContext } from '~/shared/content/private-book'
import type { ReaderContext } from '~/shared/content/reader-view'
import type { BookContent, BookMeta } from '~/shared/content/schema'
import type { SpeechBook } from '~/shared/read-aloud/speech-text'

/** A catalogue book as the read-aloud dock shows it. */
export function catalogueSpeechBook(meta: BookMeta, content: BookContent): SpeechBook {
  return {
    ...cataloguePlayerBook(meta),
    language: meta.language,
    chapterTitles: content.chapters.map((c) => c.title),
  }
}

export interface PrivateDetails {
  title: string
  author: string
  language: string
  description: string | null
  cover: PrivateCoverMeta | null
  textDirection: TextDirection | null
  pageProgression: TextDirection | null
  vertical: boolean
}

/** A private book's reader context: its details, cover and chapter count. */
export function privateContext(bookId: string, book: PrivateDetails, chapterCount: number): ReaderContext {
  return privateReaderContext({
    id: bookId,
    title: book.title,
    author: book.author,
    language: book.language,
    chapterCount,
    description: book.description,
    cover: book.cover,
    textDirection: book.textDirection,
    pageProgression: book.pageProgression,
    vertical: book.vertical,
  })
}

/** A private book as the read-aloud dock shows it. */
export function privateSpeechBook(
  bookId: string,
  book: Omit<PrivateDetails, 'description' | 'textDirection' | 'pageProgression' | 'vertical'>,
  chapterTitles: string[],
): SpeechBook {
  return { ...privatePlayerBook(bookId, book), language: book.language, chapterTitles }
}
