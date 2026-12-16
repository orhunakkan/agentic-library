import '@tanstack/react-start/server-only'
import {
  type QuizChapterView,
  type QuizResultsErrorCode,
  type QuizResultsReady,
  quizResultsEndpoint,
} from '~/shared/quizzes/contract'
import { type AskBook, openAskBook } from '../ask/ask.ts'
import { pageIndexAt } from '../ask/context.ts'
import type { Db } from '../db.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import {
  deleteBookResults,
  findResult,
  listResults,
  positionOf,
  type QuizResultRow,
  resultPageIndex,
  saveResult,
} from './store.ts'

/**
 * A result at its longest: 10 short questions of 500, 400, 3 × 120, 500, 400 and 1,000 characters, at up to 4 bytes
 * each, and more, as JSON escapes some characters.
 */
const MAX_BODY_BYTES = 192 * 1024

const quizzes = signedInEndpoints<QuizResultsErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = quizzes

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
          /**
           * A follow-up tests the pages of the quiz it follows, wherever the reader asked it from, so it is filed at
           * that quiz's place and counts as another try on its chapter.
           */
          const followed = input.followUpOf ? await findResult(db, userId, pre.found.ref, input.followUpOf) : null
          const upTo = followed && resultPageIndex(pre.text, followed) !== null ? positionOf(followed) : input.upTo
          const pageIndex = pageIndexAt(pre.text, upTo)
          const page = pageIndex === null ? undefined : pre.text.pages[pageIndex]
          if (!page) return fail(400, 'invalid')
          const place =
            'printedPage' in upTo
              ? { chapter: null, page: upTo.printedPage }
              : { chapter: upTo.chapter, page: upTo.page }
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
