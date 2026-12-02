import '@tanstack/react-start/server-only'
import { MAX_WORDS_PER_BOOK, MAX_WORDS_PER_USER } from '~/shared/vocabulary/limits'
import { isUuid } from '../../shared/uuid.ts'
import { type Capped, type CappedRaw, insertCapped, onBook } from '../books/book.ts'
import { type BookRef, bookOf } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'

export interface WordRow {
  id: string
  book: BookRef
  chapter: string | null
  page: number
  term: string
  lemma: string | null
  language: string
  sentence: string | null
  definition: string
  cardId: string | null
  lookups: number
  createdAt: Date
  lastLookedUpAt: Date
}

export type NewWord = Pick<WordRow, 'chapter' | 'page' | 'term' | 'lemma' | 'language' | 'sentence' | 'definition'> & {
  /** The term lower-cased in the book's language, which makes two lookups the same word. */
  termKey: string
}

const COLUMNS = [
  'id',
  'book_slug',
  'user_book_id',
  'chapter',
  'page',
  'term',
  'lemma',
  'language',
  'sentence',
  'definition',
  'card_id',
  'lookups',
  'created_at',
  'last_looked_up_at',
] as const

type Raw = CappedRaw<'vocabulary_words', (typeof COLUMNS)[number]>

const toRow = (word: Raw): WordRow => ({
  id: word.id,
  book: bookOf(word),
  chapter: word.chapter,
  page: word.page,
  term: word.term,
  lemma: word.lemma,
  language: word.language,
  sentence: word.sentence,
  definition: word.definition,
  cardId: word.card_id,
  lookups: word.lookups,
  createdAt: word.created_at,
  lastLookedUpAt: word.last_looked_up_at,
})

/**
 * Saves a word the reader looked up. A word already saved in the book is counted once more instead (`created:
 * false`), keeping the sentence, page and definition it was first saved with.
 */
export async function saveWord(pool: Pool, userId: number, book: BookRef, word: NewWord): Promise<Capped<WordRow>> {
  const result = await insertCapped(pool, userId, book, {
    table: 'vocabulary_words',
    limits: { perBook: MAX_WORDS_PER_BOOK, perUser: MAX_WORDS_PER_USER },
    values: {
      chapter: word.chapter,
      page: word.page,
      term: word.term,
      term_key: word.termKey,
      lemma: word.lemma,
      language: word.language,
      sentence: word.sentence,
      definition: word.definition,
    },
    returning: COLUMNS,
    same: ['term_key'],
    toRow,
  })
  if (typeof result === 'string' || result.created) return result
  const [counted] = await pool<Raw[]>`
    update vocabulary_words set lookups = lookups + 1, last_looked_up_at = now()
    where id = ${result.row.id} and user_id = ${userId}
    returning ${pool(COLUMNS)}`
  return counted ? { row: toRow(counted), created: false } : 'missing'
}

/** Whether the reader's dictionary lookups are saved to their words: on until they turn it off. */
export async function getSaveWords(db: Db, userId: number): Promise<boolean> {
  const [row] = await db<{ save_words: boolean }[]>`select save_words from users where id = ${userId}`
  return row?.save_words ?? true
}

/** Turns saving lookups on or off, and answers what it was before. */
export async function setSaveWords(db: Db, userId: number, on: boolean): Promise<boolean> {
  const [row] = await db<{ previous: boolean }[]>`
    update users u set save_words = ${on}
    from (select save_words as previous from users where id = ${userId} for update) old
    where u.id = ${userId}
    returning old.previous`
  return row?.previous ?? on
}

export async function deleteWord(db: Db, userId: number, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const result = await db`delete from vocabulary_words where id = ${id} and user_id = ${userId}`
  return result.count > 0
}

export async function deleteBookWords(db: Db, userId: number, book: BookRef): Promise<number> {
  const result = await db`delete from vocabulary_words where user_id = ${userId} and ${onBook(db, book)}`
  return result.count
}

export async function bookWords(db: Db, userId: number, book: BookRef): Promise<WordRow[]> {
  const rows = await db<Raw[]>`
    select ${db(COLUMNS)} from vocabulary_words
    where user_id = ${userId} and ${onBook(db, book)}
    order by created_at, id`
  return rows.map(toRow)
}

export interface WordBook {
  book: BookRef
  words: number
  /** When a word of the book was last looked up. */
  activeAt: Date
}

export async function wordBooks(db: Db, userId: number): Promise<WordBook[]> {
  const rows = await db<{ book_slug: string | null; user_book_id: string | null; words: string; active_at: Date }[]>`
    select book_slug, user_book_id, count(*) as words, max(last_looked_up_at) as active_at
    from vocabulary_words
    where user_id = ${userId}
    group by book_slug, user_book_id
    order by 4 desc, book_slug, user_book_id`
  return rows.map((wordBook) => ({
    book: bookOf(wordBook),
    words: Number(wordBook.words),
    activeAt: wordBook.active_at,
  }))
}
