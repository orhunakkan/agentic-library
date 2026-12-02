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
