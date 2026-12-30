import '@tanstack/react-start/server-only'
import type { StudySpan } from '~/shared/ask/events'
import { fromStored, type PagePosition } from '~/shared/content/position'
import { isRightResult, parseResultQuestions, type QuizResultQuestion } from '~/shared/quizzes/contract'
import { isUuid } from '../../shared/uuid.ts'
import type { BookText } from '../ask/book-text.ts'
import { pageIndexAt } from '../ask/context.ts'
import { onBook, ownsBook } from '../books/book.ts'
import type { BookRef } from '../books/ref.ts'
import type { Db, Pool } from '../db.ts'
import { deleteGuide } from './guides.ts'

/** The most results a reader keeps in one book; past it the oldest goes. */
export const RESULTS_PER_BOOK = 200

/** The most results a reader keeps in all; past it the oldest goes. */
export const RESULTS_PER_USER = 5_000

/** A finished quiz to keep. `chapter` and `page` are where the reader asked for it, as `PagePosition` holds them. */
export interface NewQuizResult {
  /** Chosen by the browser, a UUID. */
  id: string
  /** The chapter's slug, or null in a paged book. */
  chapter: string | null
  /** The screen page in the chapter (1-based), or the printed page in a paged book. */
  page: number
  chapterIndex: number
  span: StudySpan
  questions: QuizResultQuestion[]
  /** The quiz this one followed up; kept only when it is one of the reader's results in this book. */
  followUpOf: string | null
}

export interface QuizResultRow extends NewQuizResult {
  total: number
  correct: number
  createdAt: Date
}

interface RawRow {
  id: string
  chapter: string | null
  page: number
  chapter_index: number
  span: StudySpan
  total: number
  correct: number
  questions: unknown
  follow_up_of: string | null
  created_at: Date
}

const COLUMNS = [
  'id',
  'chapter',
  'page',
  'chapter_index',
  'span',
  'total',
  'correct',
  'questions',
  'follow_up_of',
  'created_at',
]

/** A stored place as a position: a chapter book's chapter and screen page, or a paged book's printed page. */
export const positionOf = (row: Pick<NewQuizResult, 'chapter' | 'page'>): PagePosition =>
  fromStored(row.chapter, row.page)

/** A result's page in the book as it is now; null when a re-import took it away. */
export const resultPageIndex = (text: BookText, row: Pick<NewQuizResult, 'chapter' | 'page'>) =>
  pageIndexAt(text, positionOf(row))

const rowOf = (row: RawRow, scored: Pick<QuizResultRow, 'questions' | 'total' | 'correct'>): QuizResultRow => ({
  id: row.id,
  chapter: row.chapter,
  page: row.page,
  chapterIndex: row.chapter_index,
  span: row.span,
  followUpOf: row.follow_up_of,
  createdAt: row.created_at,
  ...scored,
})

/** A stored row as the stores answer it; null when its questions no longer read. */
function toRow(row: RawRow): QuizResultRow | null {
  const questions = parseResultQuestions(row.questions)
  return questions && rowOf(row, { questions, total: row.total, correct: row.correct })
}

/** The reader's results in a book, newest first; one whose questions no longer read is left out. */
export async function listResults(db: Db, userId: number, book: BookRef): Promise<QuizResultRow[]> {
  const rows = await db<RawRow[]>`
    select ${db(COLUMNS)} from quiz_results
    where user_id = ${userId} and ${onBook(db, book)}
    order by created_at desc, id`
  return rows.map(toRow).filter((row) => row !== null)
}

/** One of the reader's results in a book; null when there is none, or it no longer reads. */
export async function findResult(db: Db, userId: number, book: BookRef, id: string): Promise<QuizResultRow | null> {
  if (!isUuid(id)) return null
  const [row] = await db<RawRow[]>`
    select ${db(COLUMNS)} from quiz_results where id = ${id} and user_id = ${userId} and ${onBook(db, book)}`
  return row ? toRow(row) : null
}

/** Resolves `followUpOf` only when it refers to an existing result of this reader in this book. */
async function resolveFollowUpId(
  tx: Db,
  userId: number,
  book: BookRef,
  followUpOf: string | null,
): Promise<string | null> {
  if (!followUpOf || !isUuid(followUpOf)) return null
  const [row] = await tx<{ id: string }[]>`
    select id from quiz_results
    where id = ${followUpOf} and user_id = ${userId} and ${onBook(tx, book)}`
  return row?.id ?? null
}

/** Deletes the reader's oldest quiz results past the per-book cap, then past the per-reader cap. */
async function pruneOldResults(tx: Db, userId: number, book: BookRef): Promise<void> {
  await tx`
    delete from quiz_results where id in (
      select id from quiz_results where user_id = ${userId} and ${onBook(tx, book)}
      order by created_at desc, id offset ${RESULTS_PER_BOOK})`
  await tx`
    delete from quiz_results where id in (
      select id from quiz_results where user_id = ${userId}
      order by created_at desc, id offset ${RESULTS_PER_USER})`
}

/**
 * Keeps a finished quiz, under the reader's row lock, and counts its score. It answers the row, `'missing'` for a book
 * the reader doesn't have, or `'taken'` for an id that is another reader's or another book's. The same id saved again
 * in the same book updates that row's questions and score, as after the reader overrules a mark, and keeps its place
 * and date, so a save tried again keeps one. A `followUpOf` that isn't one of the reader's results in this book is
 * stored as null. After a new row, the reader's oldest past RESULTS_PER_BOOK in the book, then past RESULTS_PER_USER in
 * all, are deleted.
 */
export function saveResult(
  pool: Pool,
  userId: number,
  book: BookRef,
  result: NewQuizResult,
): Promise<QuizResultRow | 'missing' | 'taken'> {
  return pool.begin(async (tx) => {
    await tx`select 1 from users where id = ${userId} for update`
    const { questions } = result
    const score = { total: questions.length, correct: questions.filter(isRightResult).length }
    if (!(await ownsBook(tx, userId, book))) return 'missing' as const
    const [held] = await tx<(RawRow & { user_id: string; book_slug: string | null; user_book_id: string | null })[]>`
      select ${tx(COLUMNS)}, user_id, book_slug, user_book_id from quiz_results where id = ${result.id}`
    if (held) {
      const same =
        Number(held.user_id) === userId && held.book_slug === book.slug && held.user_book_id === book.userBookId
      if (!same) return 'taken' as const
      await tx`
        update quiz_results set questions = ${tx.json(questions as never)}, total = ${score.total},
          correct = ${score.correct}
        where id = ${held.id}`
      return rowOf(held, { questions, ...score })
    }
    const followed = await resolveFollowUpId(tx, userId, book, result.followUpOf)
    const [created] = await tx<{ created_at: Date }[]>`
      insert into quiz_results (id, user_id, book_slug, user_book_id, chapter, page, chapter_index, span, total, correct,
        questions, follow_up_of)
      values (${result.id}, ${userId}, ${book.slug}, ${book.userBookId}, ${result.chapter}, ${result.page},
        ${result.chapterIndex}, ${result.span}, ${score.total}, ${score.correct},
        ${tx.json(questions as never)}, ${followed})
      on conflict (id) do nothing
      returning created_at`
    /** Only another reader can have raced this one to the id: this reader's saves wait on the lock. */
    if (!created) return 'taken' as const
    await pruneOldResults(tx, userId, book)
    return { ...result, followUpOf: followed, ...score, createdAt: created.created_at }
  })
}

/**
 * Deletes the reader's results in a book, with the study guide written from them, and answers how many results. It
 * takes the reader's row lock, so a guide being kept at the same time is either deleted here or not kept.
 */
export function deleteBookResults(pool: Pool, userId: number, book: BookRef): Promise<number> {
  return pool.begin(async (tx) => {
    await tx`select 1 from users where id = ${userId} for update`
    const result = await tx`delete from quiz_results where user_id = ${userId} and ${onBook(tx, book)}`
    await deleteGuide(tx, userId, book)
    return result.count
  })
}
