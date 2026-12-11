/** One thing the ⌘K palette can find: a book, a series or a chapter, with a line that places it, and where it opens. */
export interface SearchEntry {
  kind: 'book' | 'series' | 'chapter'
  title: string
  /** The line under the title: a book's author or a chapter's book; empty for a series, which has `bookCount`. */
  context: string
  /** A series' number of books, which the search palette writes in the page's language. */
  bookCount?: number
  href: string
}
