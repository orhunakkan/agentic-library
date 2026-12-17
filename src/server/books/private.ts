import '@tanstack/react-start/server-only'
import { partialChapterBook, privateAudiobookPlayer } from '~/shared/content/private-book'
import { buildReaderView } from '~/shared/content/reader-view'
import type { BookContent } from '~/shared/content/schema'
import { type BookPage, bookPages } from '~/shared/highlights/page-text'
import { chapterBookChapter } from '~/shared/read-aloud/speech-text'
import { chapterListings } from '~/shared/run-code/listings'
import { pairedListening } from '../audiobooks/pairing.ts'
import type { Db } from '../db.ts'
import { privateVersion } from '../downloads/version.ts'
import { loadBookText, loadReaderBook, loadSpeechChapter, toChapterBook } from '../user-books.ts'
import type { BuiltTextBook, OpenedBook } from './book.ts'
import { privateOfflineBook } from './offline.ts'
import { privateContext, privateSpeechBook } from './views.ts'

/** The highest page number a reader link may name. */
const MAX_PAGE = 100_000

/** A private text book its owner opened; each method reads only what it needs, and the whole text at most once. */
export function openPrivateText(db: Db, userId: number, bookId: string, opened: OpenedBook): BuiltTextBook {
  let content: Promise<BookContent> | undefined
  let pages: Promise<readonly BookPage[]> | undefined
  const loadContent = () => {
    content ??= loadBookText(db, userId, bookId).then((chapters) => toChapterBook(opened.slug, chapters ?? []))
    return content
  }
  return {
    ...opened,
    format: 'text',
    content: loadContent,
    pages: () => {
      pages ??= loadContent().then(bookPages)
      return pages
    },
    readerPage: async (part, pageNumber) => {
      if (
        pageNumber !== undefined &&
        (!/^[1-9]\d{0,5}$/.test(pageNumber) || pageNumber === '1' || Number(pageNumber) > MAX_PAGE)
      )
        return null
      const pageIndex = pageNumber === undefined ? 0 : Number(pageNumber) - 1
      const [book, listening] = await Promise.all([
        loadReaderBook(db, userId, bookId, part, pageIndex),
        pairedListening(db, userId, bookId),
      ])
      if (!book || book.html === null) return null
      const context = privateContext(bookId, book, book.chapters.length)
      const partial = partialChapterBook(opened.slug, book.chapters, {
        chapterSlug: part,
        index: pageIndex,
        html: book.html,
      })
      /** The counts reach the view only: the offline version hashes the context, and they mustn't change it. */
      const view = buildReaderView({ ...context, pageWords: book.pageWords }, partial, part, pageNumber)
      /** The paired audiobook, as its own page plays it; listening positions stay under its own slug. */
      const audio = listening && privateAudiobookPlayer(listening, listening.chapterMap)
      return view && { view, cover: context.meta.cover, audio, offlineVersion: privateVersion(context, book.chapters) }
    },
    offlineCopy: () => privateOfflineBook(db, userId, bookId),
    speechChapter: async (index) => {
      const loaded = await loadSpeechChapter(db, userId, bookId, index)
      return (
        loaded && {
          book: privateSpeechBook(bookId, loaded, loaded.chapterTitles),
          chapter: chapterBookChapter(opened.slug, loaded.chapter, index, loaded.chapterCount),
        }
      )
    },
    chapterListings: async (index) => {
      const loaded = await loadSpeechChapter(db, userId, bookId, index)
      return loaded && chapterListings(opened.slug, loaded.chapter)
    },
  }
}
