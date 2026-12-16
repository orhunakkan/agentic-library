import '@tanstack/react-start/server-only'
import { isRightResult, type QuizResultQuestion, rightAnswerOf } from '~/shared/quizzes/contract'
import type { BookText } from '../ask/book-text.ts'
import type { MissedIdea, MissedQuestion } from '../ask/context.ts'
import type { BookRef } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { findResult, listResults, type QuizResultRow, resultPageIndex } from './store.ts'

/** The most missed questions a study guide is written from. */
export const MISSED_MAX = 30

/** A result with the page it was asked on, in the book as it is now. */
export interface PlacedResult {
  row: QuizResultRow
  pageIndex: number
}

/**
 * Results by the chapter their page is in now, so they follow the book as it is; a result whose page is gone is left
 * out. Each chapter keeps the order given, newest first.
 */
export function resultsByChapter(text: BookText, rows: readonly QuizResultRow[]): Map<number, PlacedResult[]> {
  const byChapter = new Map<number, PlacedResult[]>()
  for (const row of rows) {
    const pageIndex = resultPageIndex(text, row)
    const page = pageIndex === null ? undefined : text.pages[pageIndex]
    if (pageIndex === null || !page) continue
    byChapter.set(page.chapterIndex, [...(byChapter.get(page.chapterIndex) ?? []), { row, pageIndex }])
  }
  return byChapter
}

const missedOf = (question: QuizResultQuestion): MissedQuestion => ({
  question: question.question,
  rightAnswer: rightAnswerOf(question),
  why: question.why,
})

/**
 * What a follow-up quiz tests again: the questions the reader missed in one of their results in this book, and the page
 * that quiz was asked on. They are read from the account, not taken from the follow-up's request, but the browser saved
 * them, so they are no more trusted than a typed question: followUpPart escapes them. Null when the result isn't theirs
 * in this book, nothing was missed, or its page is gone or past the reader's.
 */
export async function missedIn(
  db: Db,
  userId: number,
  text: BookText,
  book: BookRef,
  resultId: string,
  readerPage: number,
): Promise<{ missed: MissedQuestion[]; pageIndex: number } | null> {
  const result = await findResult(db, userId, book, resultId)
  if (!result) return null
  const missed = result.questions.filter((question) => !isRightResult(question)).map(missedOf)
  const pageIndex = resultPageIndex(text, result)
  return missed.length && pageIndex !== null && pageIndex <= readerPage ? { missed, pageIndex } : null
}

/** "Chapter 3: The Ball", or "Chapter 3" alone when the title says no more than that. */
function chapterName(text: BookText, chapterIndex: number): string {
  const number = `Chapter ${chapterIndex + 1}`
  const title = text.chapters[chapterIndex]?.title.trim() ?? ''
  return title && title.toLowerCase() !== number.toLowerCase() ? `${number}: ${title}` : number
}

/**
 * What a study guide is written from: the questions missed in each chapter's newest result, so an idea got right on a
 * later try isn't among them. A chapter whose newest result was asked past the reader's page is left out. At most
 * MISSED_MAX, from the newest results, in reading order. As little trusted as `missedIn`'s.
 */
export async function missedInBook(
  db: Db,
  userId: number,
  text: BookText,
  book: BookRef,
  readerPage: number,
): Promise<MissedIdea[]> {
  const newest = [...resultsByChapter(text, await listResults(db, userId, book))]
    .flatMap(([chapterIndex, [latest]]) => (latest ? [{ chapterIndex, ...latest }] : []))
    .filter((result) => result.pageIndex <= readerPage)
    .sort((a, b) => b.row.createdAt.getTime() - a.row.createdAt.getTime())
  return newest
    .flatMap(({ chapterIndex, row }) =>
      row.questions.filter((question) => !isRightResult(question)).map((question) => ({ chapterIndex, question })),
    )
    .slice(0, MISSED_MAX)
    .sort((a, b) => a.chapterIndex - b.chapterIndex)
    .map(({ chapterIndex, question }) => ({
      ...missedOf(question),
      chapter: chapterName(text, chapterIndex),
      given: question.kind ? question.given : question.choices[question.picked],
    }))
}
