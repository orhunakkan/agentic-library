/** One thing the ⌘K palette can find: a book, a series or a chapter, with a line that places it, and where it opens. */
export interface SearchEntry {
  kind: 'book' | 'series' | 'chapter'
  title: string
  /** The line under the title: a book's author, a series' book count, or a chapter's book. */
  context: string
  href: string
}
