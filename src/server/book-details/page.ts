import '@tanstack/react-start/server-only'
import {
  buildPrivateAudiobookPage,
  buildPrivateBookPage,
  type PrivateAudiobookPage,
  type PrivateBookPage,
} from '../../shared/content/private-book.ts'
import { chapterMap, ebookChoices, pairedAudiobook, pairedEbook } from '../audiobooks/pairing.ts'
import { audiobookChapters, loadAudiobook } from '../audiobooks/store.ts'
import type { Db } from '../db.ts'
import { loadBookPage } from '../user-books.ts'

export type PrivatePage = { format: 'text'; page: PrivateBookPage } | { format: 'audio'; page: PrivateAudiobookPage }

/** The audiobook paired with the reader's ebook, with the chapters it plays and the map into the ebook, or null. */
async function audiobookFor(db: Db, userId: number, ebookId: string) {
  const audiobook = await pairedAudiobook(db, userId, ebookId)
  if (!audiobook) return null
  const [chapters, map] = await Promise.all([
    audiobookChapters(db, userId, audiobook.id),
    chapterMap(db, userId, audiobook.id),
  ])
  return chapters.length ? { ...audiobook, chapters, chapterMap: map } : null
}

/**
 * The page of one of the reader's ready books, with its pair: an ebook's paired audiobook to listen to, or an
 * audiobook's paired ebook, or the ebooks it could pair with. Null when the reader has no such book.
 */
export async function loadPrivateBookPage(db: Db, userId: number, id: string): Promise<PrivatePage | null> {
  const [book, audiobook] = await Promise.all([loadBookPage(db, userId, id), audiobookFor(db, userId, id)])
  if (book) return { format: 'text', page: buildPrivateBookPage(book, audiobook) }
  const [audio, ebook, choices, map] = await Promise.all([
    loadAudiobook(db, userId, id),
    pairedEbook(db, userId, id),
    ebookChoices(db, userId),
    chapterMap(db, userId, id),
  ])
  if (!audio) return null
  return { format: 'audio', page: buildPrivateAudiobookPage(audio, { ebook, choices, chapterMap: map }) }
}
