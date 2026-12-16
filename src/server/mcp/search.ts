import '@tanstack/react-start/server-only'
import type { ApiCard, ApiHighlight, ApiNote } from '../../shared/api/v1.ts'
import { passageSnippet } from '../../shared/content/book-search.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { matchesQuery } from '../../shared/lib/search.ts'
import { toApiCard } from '../api/v1/cards.ts'
import { absolute } from '../api/v1/gate.ts'
import { highlightData } from '../api/v1/highlights.ts'
import { toApiNote } from '../api/v1/notes.ts'
import { type OpenedPages, openedPages } from '../books/opened.ts'
import type { Pool } from '../db.ts'
import { cardsForSearch, getCard } from '../flashcards/store.ts'
import { searchEveryBook } from '../highlights/search.ts'
import { timedPassages } from '../library-search/search.ts'
import { noteTexts } from '../notes/page-texts.ts'
import { listNotes } from '../notes/store.ts'

/** What a library search can look in, in the order it answers them. */
export const SEARCH_KINDS = ['text', 'highlights', 'cards', 'notes'] as const

export type SearchKind = (typeof SEARCH_KINDS)[number]

/** A page of the reader's own books or articles that holds the words. */
export interface LibraryTextHit {
  book: string
  bookTitle: string
  kind: 'book' | 'article'
  chapterTitle: string
  page: number
  snippet: string
  url: string
}

/** What a library search found: one list for each kind asked for. */
export interface LibrarySearchAnswer {
  text?: LibraryTextHit[]
  /** There only when the text took too long to search, so its list is empty for want of time, not of hits. */
  textTimedOut?: true
  highlights?: ApiHighlight[]
  cards?: ApiCard[]
  /**
   * Each with the part of its read handwriting around the words, or its opening words when it was found by its title;
   * null when none of it has been read.
   */
  notes?: (ApiNote & { snippet: string | null })[]
}

/** A snippet's parts as plain text, for an agent. */
export const snippetText = (snippet: readonly { text: string }[]): string => snippet.map((part) => part.text).join('')

/** The rows found, each read in full; one deleted since the search is left out. */
async function inFull<Row, Full>(rows: readonly Row[], read: (row: Row) => Promise<Full | null>): Promise<Full[]> {
  const found: Full[] = []
  for (const row of rows) {
    const full = await read(row)
    if (full !== null) found.push(full)
  }
  return found
}

async function textHits(db: Pool, userId: number, query: string, limit: number) {
  const passages = await timedPassages(db, userId, query, { limit })
  if (!passages) return { text: [], textTimedOut: true as const }
  return {
    text: passages.map(
      (passage): LibraryTextHit => ({
        book: privateBookSlug(passage.bookId),
        bookTitle: passage.bookTitle,
        kind: passage.kind,
        chapterTitle: passage.chapterTitle,
        page: passage.page,
        snippet: snippetText(passageSnippet(passage.body, query)),
        url: absolute(passage.href),
      }),
    ),
  }
}

/**
 * Finds `query` across the reader's library, at most `limit` of each of `kinds`: pages of their own books and articles,
 * best first, and the highlights, cards and notes that hold every word, newest first. The kinds are searched one after
 * another, so one search never holds more than one of the pool's connections, and a book is opened once for them all.
 */
export async function searchReaderLibrary(
  db: Pool,
  userId: number,
  { query, kinds, limit }: { query: string; kinds: readonly SearchKind[]; limit: number },
): Promise<LibrarySearchAnswer> {
  const answer: LibrarySearchAnswer = {}
  const books = new Map<string, OpenedPages>()
  if (kinds.includes('text')) Object.assign(answer, await textHits(db, userId, query, limit))
  if (kinds.includes('highlights')) {
    const { hits } = await searchEveryBook(db, userId, { q: query })
    answer.highlights = await inFull(hits.slice(0, limit), ({ id }) => highlightData(db, userId, id, books))
  }
  if (kinds.includes('cards')) {
    const matching = (await cardsForSearch(db, userId)).filter((card) => matchesQuery(query, [card.front, card.back]))
    const cards = await inFull(matching.slice(0, limit), ({ id }) => getCard(db, userId, id))
    await openedPages(
      db,
      userId,
      cards.map((card) => card.book),
      books,
    )
    answer.cards = cards.map((card) => toApiCard(card, books))
  }
  if (kinds.includes('notes')) {
    const texts = await noteTexts(db, userId)
    const read = (id: string) => texts.get(id) ?? []
    const matching = (await listNotes(db, userId)).filter((note) =>
      matchesQuery(query, [note.title ?? '', ...read(note.id)]),
    )
    answer.notes = matching.slice(0, limit).map((note) => {
      const body = read(note.id).join('\n\n')
      return { ...toApiNote(note), snippet: body.trim() ? snippetText(passageSnippet(body, query)) : null }
    })
  }
  return answer
}
