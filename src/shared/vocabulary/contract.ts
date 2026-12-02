import type { PagePosition } from '../content/position.ts'

/** A word the reader looked up, as the Words page and the lookup card show it. */
export interface WordView {
  id: string
  term: string
  lemma: string | null
  /** The language code of the dictionary entry the definition came from. */
  language: string
  sentence: string | null
  definition: string
  /** The page the word was first looked up on; null when the book no longer has that page. */
  source: { pageHref: string; label: string } | null
  /** The flashcard made from the word, or null. */
  cardId: string | null
  lookups: number
  createdAt: string
}

/** A book with words on the Words page. */
export interface WordBookSummary {
  slug: string
  title: string
  /** The book is gone from the library: its words can still be deleted. */
  removed: boolean
  words: number
  /** When a word of the book was last looked up. */
  activeAt: string
}

/** One book's words, on its Words page. */
export interface BookVocabulary {
  /** `language` is the book's own, which its sentences are in. */
  book: { slug: string; title: string; href: string; language: string }
  words: WordView[]
}

/** The body of `POST /account/vocabulary/new`. */
export interface SaveWordRequest {
  book: string
  term: string
  position: PagePosition
  sentence?: string
  lemma?: string
  language: string
  definition: string
}
