import '@tanstack/react-start/server-only'
import type { PagePosition } from '~/shared/content/position'
import {
  type QuizChapterView,
  type QuizResultsErrorCode,
  type QuizResultsReady,
  quizResultsEndpoint,
} from '~/shared/quizzes/contract'
import { type AskBook, openAskBook } from '../ask/ask.ts'
import type { BookText } from '../ask/book-text.ts'
import { pageIndexAt } from '../ask/context.ts'
import type { Db } from '../db.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import { deleteBookResults, listResults, type QuizResultRow, saveResult } from './store.ts'

/** A result at its longest: 10 questions of 500, 4 × 300 and 1,000 characters, at up to 4 bytes each, and more. */
const MAX_BODY_BYTES = 128 * 1024

const quizzes = signedInEndpoints<QuizResultsErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = quizzes

/** A stored place as a position: a chapter book's chapter and screen page, or a paged book's printed page. */
export const positionOf = (row: Pick<QuizResultRow, 'chapter' | 'page'>): PagePosition =>
  row.chapter === null ? { printedPage: row.page } : { chapter: row.chapter, page: row.page }

/** A result's page in the book as it is now; null when a re-import took it away. */
export const resultPageIndex = (text: BookText, row: Pick<QuizResultRow, 'chapter' | 'page'>) =>
  pageIndexAt(text, positionOf(row))

/**
 * The reader's results in a book, a row per chapter in reading order, each with its newest result. A chapter is the one
 * the result's page is in now, so the list follows the book as it is; a result whose page is gone is left out.
 */
async function chaptersOf(db: Db, userId: number, book: AskBook, readerPage: number): Promise<QuizResultsReady> {
  const { text } = book
  const byChapter = new Map<number, { row: QuizResultRow; pageIndex: number }[]>()
  for (const row of await listResults(db, userId, book.found.ref)) {
    const pageIndex = resultPageIndex(text, row)
    const page = pageIndex === null ? undefined : text.pages[pageIndex]
    if (pageIndex === null || !page) continue
    byChapter.set(page.chapterIndex, [...(byChapter.get(page.chapterIndex) ?? []), { row, pageIndex }])
  }
  const chapters: QuizChapterView[] = [...byChapter.entries()]
    .sort(([a], [b]) => a - b)
    .map(([chapterIndex, results]) => {
      const [{ row, pageIndex }] = results as [(typeof results)[number]]
      const missed = row.total - row.correct
      return {
        chapterIndex,
        chapterTitle: text.chapters[chapterIndex]?.title ?? '',
        attempts: results.length,
        latest: {
          id: row.id,
          correct: row.correct,
          total: row.total,
          missed,
          createdAt: row.createdAt.toISOString(),
          label: text.pages[pageIndex]?.label ?? '',
        },
        canFollowUp: missed > 0 && pageIndex <= readerPage,
      }
    })
  return { state: 'ready', chapters }
}

async function openedBook({ session, db }: Gate, slug: string) {
  return (await openAskBook(db, session.userId, slug)) ?? fail(404, 'not_found')
}

/**
 * A book's quiz results. `save` keeps a finished quiz at the page it was asked from and answers its id; `list` answers
 * the results a chapter at a time, up to what the reader's page allows a follow-up on; `delete` answers how many went.
 * Saving sends nothing to a provider, so there is no quota: the per-book and per-reader caps bound the rows.
 */
export const handleQuizResults = (request: Request, slug: string) =>
  quizzes.serve(
    quizResultsEndpoint(slug),
    request,
    { log: 'quiz results', before: (gate) => openedBook(gate, slug) },
    async ({ session, db, pre, input }) => {
      const { userId } = session
      switch (input.action) {
        case 'list': {
          const readerPage = pageIndexAt(pre.text, input.position)
          if (readerPage === null) return fail(400, 'invalid')
          return { status: 200, answer: await chaptersOf(db, userId, pre, readerPage) }
        }
        case 'save': {
          const pageIndex = pageIndexAt(pre.text, input.upTo)
          const page = pageIndex === null ? undefined : pre.text.pages[pageIndex]
          if (!page) return fail(400, 'invalid')
          const place =
            'printedPage' in input.upTo
              ? { chapter: null, page: input.upTo.printedPage }
              : { chapter: input.upTo.chapter, page: input.upTo.page }
          const saved = await saveResult(db, userId, pre.found.ref, {
            id: input.id,
            ...place,
            chapterIndex: page.chapterIndex,
            span: input.span,
            questions: input.questions,
            followUpOf: input.followUpOf,
          })
          if (saved === 'missing') return fail(404, 'not_found')
          if (saved === 'taken') return fail(400, 'invalid')
          return { status: 200, answer: { id: saved.id } }
        }
        case 'delete':
          return { status: 200, answer: { deleted: await deleteBookResults(db, userId, pre.found.ref) } }
      }
    },
  )
