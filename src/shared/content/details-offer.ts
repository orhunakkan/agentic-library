import type { FilledField } from '../import/details.ts'
import type { CoverImage } from './library.ts'
import type { LookupSource } from './private-book.ts'

/** A match found by a book's title and author, for the reader to say whether it is their book. */
export interface DetailsOffer {
  /** The book as it is in the library. */
  book: { id: string; title: string; author: string }
  source: LookupSource
  /** The match's page on its site. */
  url: string
  title: string
  author: string | null
  year: number | null
  description: string | null
  series: { name: string; number: number | null } | null
  /** Its cover, served by Folio. */
  cover: CoverImage | null
  /** What it would add: the fields the match has and the book still lacks, at least one. */
  adds: FilledField[]
}
