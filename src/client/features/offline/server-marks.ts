import { getBookBookmarks, getBookHighlights } from '~/server/account-functions'
import type { MarksLoaders } from './marks-store'

/** Loads a book's two lists from the server, for the snapshot kept with its download. */
export const serverMarks: MarksLoaders = {
  highlights: (book) => getBookHighlights({ data: { book } }),
  bookmarks: (book) => getBookBookmarks({ data: { book } }),
}
