import type { HighlightColor } from '../highlights/colors.ts'
import type { NotePage } from '../notes/format.ts'

/**
 * The shapes the public API answers under /api/v1/. They are a contract with outside clients: a field may be added,
 * but none is renamed, removed or changed in meaning. A breaking change goes under /api/v2/.
 */

/** A list, and the cursor for the next page of it, or null when this is the last. */
export interface ApiPage<T> {
  items: T[]
  next: string | null
}

/** Where the reader is in a book: the page they see, and when and on which device they were there. */
export interface ApiPlace {
  label: string
  chapterTitle: string
  /** Absolute link to that page in the reader. */
  url: string
  at: string
  device: string
}

export interface ApiBook {
  /** The book slug: `u-<uuid>` for the reader's own, the catalogue slug otherwise. */
  book: string
  source: 'mine' | 'catalogue'
  kind: 'book' | 'audiobook' | 'article'
  title: string
  author: string
  language: string
  /** Null for catalogue books. */
  addedAt: string | null
  /** Absolute link to the book in Folio. */
  url: string
  articleUrl: string | null
  /** Where the reader is, from their reading places. */
  place: ApiPlace | null
  /** When the reader last finished the book (the newest finish, after a re-read), or null. */
  finishedAt: string | null
  highlights: number
  cards: number
}

export interface ApiChapter {
  title: string
  /** Absolute link to the chapter's first page in the reader. */
  url: string
}

/** One book, with its chapters in order (none for an audiobook). */
export interface ApiBookDetail extends ApiBook {
  chapters: ApiChapter[]
}

export type ApiError =
  | 'signed_out'
  | 'insufficient_scope'
  | 'not_found'
  | 'invalid'
  | 'limited'
  | 'unavailable'
  | 'failed'

export interface ApiHighlight {
  id: string
  book: string
  bookTitle: string
  text: string
  note: string | null
  /** Its tags, lower case, in the order the reader gave them. */
  tags: string[]
  color: HighlightColor
  chapterTitle: string | null
  /** The page label the reader sees, null when the passage can't be found. */
  label: string | null
  /** Absolute link to the highlight in the reader, null when the passage can't be found. */
  url: string | null
  createdAt: string
  updatedAt: string
}

/** Where the reader is in one book. */
export type ApiProgress = { book: string; bookTitle: string } & ApiPlace

export interface ApiCard {
  id: string
  book: string
  bookTitle: string
  front: string
  back: string
  /**
   * The Leitner box, 0 to 5, the card was in before Folio scheduled cards with FSRS (#48). No longer changed by a
   * review, and 0 for every card made since; kept so v1 readers don't break. Use `dueAt` for the schedule.
   */
  box: number
  dueAt: string
  reviewedAt: string | null
  createdAt: string
  /** Absolute link to the page the card came from, null when it can't be found. */
  url: string | null
}

export interface ApiNote {
  id: string
  title: string | null
  revision: number
  pageCount: number
  createdAt: string
  updatedAt: string
  /** Absolute link to the note in Folio. */
  url: string
}

/** One note with every page, in order. */
export interface ApiNoteDetail extends ApiNote {
  pages: NotePage[]
}
