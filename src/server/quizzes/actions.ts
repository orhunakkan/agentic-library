import '@tanstack/react-start/server-only'
import { type PagePosition, toStored } from '~/shared/content/position'
import {
  type QuizChapterView,
  type QuizResultSaved,
  type QuizResultsBody,
  type QuizResultsErrorCode,
  type QuizResultsReady,
  type QuizResultsRefusal,
  quizResultsEndpoint,
  type ShortAnswerToMark,
  type ShortMark,
  type StudyGuideView,
} from '~/shared/quizzes/contract'
import { modelOf, readerAiTarget, withTargetKey } from '../ai-call.ts'
import { type AskBook, type AskOptions, openAskBook } from '../ask/ask.ts'
import type { BookText } from '../ask/book-text.ts'
import { pageIndexAt } from '../ask/context.ts'
import { requestIp } from '../auth.ts'
import type { Db, Pool } from '../db.ts'
import { take } from '../quota.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import { deleteGuide, getGuide } from './guides.ts'
import { markShort } from './marking.ts'
import { resultsByChapter } from './missed.ts'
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

const quizzes = signedInEndpoints<QuizResultsErrorCode, QuizResultsRefusal>({ maxBytes: MAX_BODY_BYTES })
const { fail } = quizzes

/** The page at a position in the book as it is now; undefined when the book has no such page. */
function pageAt(text: BookText, position: PagePosition) {
  const pageIndex = pageIndexAt(text, position)
  return pageIndex === null ? undefined : text.pages[pageIndex]
}

/** The reader's results in a book, a row per chapter in reading order, each with its newest result, and the guide. */
async function chaptersOf(db: Db, userId: number, book: AskBook, readerPage: number): Promise<QuizResultsReady> {
  const { text } = book
  const rows = await listResults(db, userId, book.found.ref)
  const chapters: QuizChapterView[] = [...resultsByChapter(text, rows)]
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
  return { state: 'ready', chapters, guide: await guideOf(db, userId, book, rows) }
}

/** The book's study guide as the panel shows it, outdated once a quiz has been finished since. */
async function guideOf(
  db: Db,
  userId: number,
  { found, text }: AskBook,
  results: readonly QuizResultRow[],
): Promise<StudyGuideView | null> {
  const guide = await getGuide(db, userId, found.ref)
  if (!guide) return null
  return {
    text: guide.text,
    citations: guide.citations,
    label: pageAt(text, guide.position)?.label ?? null,
    createdAt: guide.writtenAt.toISOString(),
    outdated: results.some((row) => row.createdAt > guide.writtenAt),
  }
}

async function openedBook({ session, db }: Gate, slug: string) {
  return (await openAskBook(db, session.userId, slug)) ?? fail(404, 'not_found')
}

/**
 * Marks a short answer with the model that answers the reader, on their key or their endpoint. It sends the page the
 * question was drawn from and no more of the book, and spends one of the hour's Ask questions.
 */
async function marked(
  { db, userId, book, request }: { db: Pool; userId: number; book: AskBook; request: Request },
  { question, expected, points, position, given }: ShortAnswerToMark,
  options: AskOptions,
): Promise<ShortMark | Response> {
  const page = pageAt(book.text, position)
  if (!page) return fail(400, 'invalid')
  const target = await readerAiTarget(db, userId)
  if (!target) return fail(409, 'no_key')
  const taken = await take(db, userId, 'ask', {
    ip: requestIp(request),
    detail: { book: book.found.slug, model: modelOf(target), provider: target.provider, action: 'mark' },
  })
  if (!taken.ok) return fail(429, 'limit', { retryAt: taken.retryAt.toISOString() })
  const input = { question, expected, points, page: page.blocks.join('\n\n'), given }
  const mark = await withTargetKey(db, userId, target, (apiKey) =>
    markShort(target, input, apiKey, { fetch: options.fetch, signal: request.signal }),
  )
  const spent = { inputTokens: mark.inputTokens, outputTokens: mark.outputTokens }
  await taken.settle('error' in mark ? { error: mark.error, ...spent } : spent)
  if ('error' in mark) return fail(mark.error === 'too_long' ? 413 : 502, mark.error)
  return { right: mark.right, feedback: mark.feedback }
}

type QuizSaveInput = Extract<QuizResultsBody, { action: 'save' }>

/**
 * Keeps a finished quiz at the page it was asked from, or at the followed quiz's page when it is a follow-up so it
 * counts as another try on that chapter.
 */
async function saveQuizResult(
  db: Pool,
  userId: number,
  book: AskBook,
  input: QuizSaveInput,
): Promise<QuizResultSaved | Response> {
  const followed = input.followUpOf ? await findResult(db, userId, book.found.ref, input.followUpOf) : null
  const upTo = followed && resultPageIndex(book.text, followed) !== null ? positionOf(followed) : input.upTo
  const page = pageAt(book.text, upTo)
  if (!page) return fail(400, 'invalid')
  const saved = await saveResult(db, userId, book.found.ref, {
    id: input.id,
    ...toStored(upTo),
    chapterIndex: page.chapterIndex,
    span: input.span,
    questions: input.questions,
    followUpOf: input.followUpOf,
  })
  if (saved === 'missing') return fail(404, 'not_found')
  if (saved === 'taken') return fail(400, 'invalid')
  return { id: saved.id }
}

/**
 * A book's quiz results. `save` keeps a finished quiz at the page it was asked from and answers its id; `list` answers
 * the results a chapter at a time, up to what the reader's page allows a follow-up on, with the book's study guide;
 * `delete` answers how many went, the guide with them, and `delete_guide` takes the guide alone.
 * `mark` marks one short answer. Only it sends anything to a provider, so only it has a quota: the per-book and
 * per-reader caps bound the rows.
 */
export const handleQuizResults = (request: Request, slug: string, options: AskOptions = {}) =>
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
          const saved = await saveQuizResult(db, userId, pre, input)
          return saved instanceof Response ? saved : { status: 200, answer: saved }
        }
        case 'mark': {
          const mark = await marked({ db, userId, book: pre, request }, input, options)
          return mark instanceof Response ? mark : { status: 200, answer: mark }
        }
        case 'delete_guide':
          return { status: 200, answer: { deleted: await deleteGuide(db, userId, pre.found.ref) } }
        case 'delete':
          return { status: 200, answer: { deleted: await deleteBookResults(db, userId, pre.found.ref) } }
      }
    },
  )
