import '@tanstack/react-start/server-only'
import { type CardOrigin, MAX_CARDS_PER_BOOK, MAX_CARDS_PER_USER } from '~/shared/flashcards/limits'
import type { ReviewResult } from '~/shared/flashcards/schedule'
import { isUuid } from '../../shared/uuid.ts'
import { type Capped, type CappedRaw, insertCapped, onBook } from '../books/book.ts'
import { type BookRef, bookOf } from '../books/ref.ts'
import { type Db, isUniqueViolation, type PageCursor, type Pool } from '../db.ts'
import { gradeNumber, parseState, review, seedFromBox } from './fsrs.ts'

export interface CardRow {
  id: string
  book: BookRef
  chapter: string | null
  /** Null for a card written by hand on the Flashcards page, which belongs to no page. */
  page: number | null
  front: string
  back: string
  origin: string
  /** The Leitner box before FSRS: no longer written, read only to seed a card's first FSRS state. */
  box: number
  dueAt: Date
  reviewedAt: Date | null
  createdAt: Date
}

export type NewCard = Pick<CardRow, 'chapter' | 'page' | 'front' | 'back'> & { origin: CardOrigin }

const COLUMNS = [
  'id',
  'book_slug',
  'user_book_id',
  'chapter',
  'page',
  'front',
  'back',
  'origin',
  'box',
  'due_at',
  'reviewed_at',
  'created_at',
] as const

type Raw = CappedRaw<'flashcards', (typeof COLUMNS)[number]>

const toRow = (card: Raw): CardRow => ({
  id: card.id,
  book: bookOf(card),
  chapter: card.chapter,
  page: card.page,
  front: card.front,
  back: card.back,
  origin: card.origin,
  box: card.box,
  dueAt: card.due_at,
  reviewedAt: card.reviewed_at,
  createdAt: card.created_at,
})

/** A card saved, or the one with the same front already there (`created: false`). */
export type SaveResult = Capped<CardRow>

export function saveCard(pool: Pool, userId: number, book: BookRef, card: NewCard): Promise<SaveResult> {
  return insertCapped(pool, userId, book, {
    table: 'flashcards',
    limits: { perBook: MAX_CARDS_PER_BOOK, perUser: MAX_CARDS_PER_USER },
    values: { chapter: card.chapter, page: card.page, front: card.front, back: card.back, origin: card.origin },
    returning: COLUMNS,
    same: ['front'],
    toRow,
  })
}

/**
 * Grades the reader's card and schedules it with FSRS, in one transaction: its stored state, or one seeded from its
 * Leitner box, is reviewed, the new state and due date are written, and the review is kept in `flashcard_reviews`.
 * The state and log hold dates, which `json` writes as ISO strings, as `parseState` reads them back.
 */
export function reviewCard(
  pool: Pool,
  userId: number,
  id: string,
  result: ReviewResult,
  now: Date,
): Promise<CardRow | null> {
  if (!isUuid(id)) return Promise.resolve(null)
  return pool.begin(async (tx) => {
    const [row] = await tx<{ box: number; fsrs: unknown; due_at: Date; reviewed_at: Date | null }[]>`
      select box, fsrs, due_at, reviewed_at from flashcards where id = ${id} and user_id = ${userId} for update`
    if (!row) return null
    const state = parseState(row.fsrs) ?? (await seedFromBox(row.box, row.reviewed_at, row.due_at, id))
    const next = await review(state, result, now)
    const [updated] = await tx<Raw[]>`
      update flashcards set fsrs = ${tx.json(next.state as never)}, due_at = ${next.dueAt}, reviewed_at = ${now}
      where id = ${id} and user_id = ${userId}
      returning ${tx(COLUMNS)}`
    await tx`
      insert into flashcard_reviews (card_id, user_id, grade, reviewed_at, revlog)
      values (${id}, ${userId}, ${gradeNumber(result)}, ${now}, ${tx.json(next.revlog as never)})`
    return updated ? toRow(updated) : null
  })
}

const FRONT_INDEXES = ['flashcards_user_slug_front_idx', 'flashcards_user_book_front_idx']

/**
 * Gives the reader's card a new front and back, leaving its schedule as it is: the card, null when it isn't theirs, or
 * `'exists'` when another card in the book already has that front.
 */
export async function updateCard(
  db: Db,
  userId: number,
  id: string,
  text: { front: string; back: string },
): Promise<CardRow | 'exists' | null> {
  if (!isUuid(id)) return null
  try {
    const [row] = await db<Raw[]>`
      update flashcards set front = ${text.front}, back = ${text.back}
      where id = ${id} and user_id = ${userId}
      returning ${db(COLUMNS)}`
    return row ? toRow(row) : null
  } catch (error) {
    if (FRONT_INDEXES.some((index) => isUniqueViolation(error, index))) return 'exists'
    throw error
  }
}

export async function getCard(db: Db, userId: number, id: string): Promise<CardRow | null> {
  if (!isUuid(id)) return null
  const [row] = await db<Raw[]>`select ${db(COLUMNS)} from flashcards where id = ${id} and user_id = ${userId}`
  return row ? toRow(row) : null
}

export async function deleteCard(db: Db, userId: number, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const result = await db`delete from flashcards where id = ${id} and user_id = ${userId}`
  return result.count > 0
}

export async function deleteBookCards(db: Db, userId: number, book: BookRef): Promise<number> {
  const result = await db`delete from flashcards where user_id = ${userId} and ${onBook(db, book)}`
  return result.count
}

export async function bookCards(db: Db, userId: number, book: BookRef): Promise<CardRow[]> {
  const rows = await db<Raw[]>`
    select ${db(COLUMNS)} from flashcards
    where user_id = ${userId} and ${onBook(db, book)}
    order by created_at, id`
  return rows.map(toRow)
}

export async function dueCards(db: Db, userId: number, book: BookRef, now: Date, limit: number): Promise<CardRow[]> {
  const rows = await db<Raw[]>`
    select ${db(COLUMNS)} from flashcards
    where user_id = ${userId} and ${onBook(db, book)} and due_at <= ${now}
    order by due_at, created_at, id
    limit ${limit}`
  return rows.map(toRow)
}

/**
 * One page of the reader's cards, oldest first: ordered by `created_at`, then `id`, with `at`, the card's
 * `created_at` to the microsecond, for the cursor. Due cards only when `due`, by the database's clock, which set
 * each card's `due_at`: a millisecond time from here would miss a card made in the same millisecond. Answers up to
 * `limit + 1` rows, so the caller can tell there is more.
 */
export async function cardsPage(
  db: Db,
  userId: number,
  { book, due, cursor, limit }: { book: BookRef | null; due: boolean; cursor: PageCursor | null; limit: number },
): Promise<(CardRow & { at: string })[]> {
  const rows = await db<(Raw & { at: string })[]>`
    select ${db(COLUMNS)},
      to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from flashcards
    where user_id = ${userId}
      and ${book ? onBook(db, book) : db`true`}
      and ${due ? db`due_at <= now()` : db`true`}
      and ${cursor ? db`(created_at, id) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)` : db`true`}
    order by created_at, id
    limit ${limit + 1}`
  return rows.map((row) => ({ ...toRow(row), at: row.at }))
}

/** A card as a search looks through it: what it says, and its book. */
export type CardText = Pick<CardRow, 'id' | 'book' | 'front' | 'back'>

/** What every card of the reader's says, newest first. The words are matched in Node, as a highlight search's are. */
export async function cardsForSearch(db: Db, userId: number): Promise<CardText[]> {
  const rows = await db<Pick<Raw, 'id' | 'book_slug' | 'user_book_id' | 'front' | 'back'>[]>`
    select id, book_slug, user_book_id, front, back from flashcards
    where user_id = ${userId}
    order by created_at desc, id`
  return rows.map((card) => ({ id: card.id, book: bookOf(card), front: card.front, back: card.back }))
}

export interface CardBook {
  book: BookRef
  cards: number
  due: number
  nextDueAt: Date
  activeAt: Date
}

export async function cardBooks(db: Db, userId: number, now: Date): Promise<CardBook[]> {
  const rows = await db<
    {
      book_slug: string | null
      user_book_id: string | null
      cards: string
      due: string
      next_due_at: Date
      active_at: Date
    }[]
  >`
    select book_slug, user_book_id, count(*) as cards, count(*) filter (where due_at <= ${now}) as due,
      min(due_at) as next_due_at, max(greatest(created_at, coalesce(reviewed_at, created_at))) as active_at
    from flashcards
    where user_id = ${userId}
    group by book_slug, user_book_id
    order by 6 desc, book_slug, user_book_id`
  return rows.map((cardBook) => ({
    book: bookOf(cardBook),
    cards: Number(cardBook.cards),
    due: Number(cardBook.due),
    nextDueAt: cardBook.next_due_at,
    activeAt: cardBook.active_at,
  }))
}
