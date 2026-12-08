import { type ChangeResult, post, readChange } from '~/client/lib/post'
import type { PagePosition } from '~/shared/content/position'
import { isObject } from '~/shared/lib/json-shape'
import {
  type QuizChapterView,
  type QuizResultSaved,
  type QuizResultsBody,
  type QuizResultsDeleted,
  type QuizResultsErrorCode,
  type QuizResultsState,
  quizResultsEndpoint,
} from '~/shared/quizzes/contract'
import type { QuizResultToSave } from './quiz-saves'

export type QuizResultsResult<T> = ChangeResult<T, QuizResultsErrorCode>

const CODES = ['signed_out', 'not_found', 'invalid'] as const satisfies readonly QuizResultsErrorCode[]

const isText = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

const isLatest = (value: unknown): value is QuizChapterView['latest'] =>
  isObject(value) &&
  isText(value.id) &&
  isCount(value.correct) &&
  isCount(value.total) &&
  isCount(value.missed) &&
  isText(value.createdAt) &&
  isText(value.label)

const isChapter = (value: unknown): value is QuizChapterView =>
  isObject(value) &&
  isCount(value.chapterIndex) &&
  isText(value.chapterTitle) &&
  isCount(value.attempts) &&
  isLatest(value.latest) &&
  typeof value.canFollowUp === 'boolean'

/** Posts a body and checks the answer with `pick`; a request that never arrives is `failed`. */
async function send<T>(
  book: string,
  body: QuizResultsBody,
  pick: (answer: Record<string, unknown>) => T | undefined,
): Promise<QuizResultsResult<T>> {
  try {
    return await readChange(await post(quizResultsEndpoint(book).path, body), pick, CODES)
  } catch {
    return { ok: false, problem: 'failed' }
  }
}

/** Keeps a finished quiz in the reader's account; it answers the id it is kept under. */
export const saveQuizResult = (book: string, result: QuizResultToSave) =>
  send<QuizResultSaved>(book, { action: 'save', ...result }, (answer) =>
    isText(answer.id) ? { id: answer.id } : undefined,
  )

/** The reader's quizzes in a book, a chapter at a time; null when they couldn't be read. */
export async function listQuizResults(book: string, position: PagePosition): Promise<QuizResultsState | null> {
  const listed = await send(book, { action: 'list', position }, (answer) =>
    answer.state === 'ready' && Array.isArray(answer.chapters) && answer.chapters.every(isChapter)
      ? { state: 'ready' as const, chapters: answer.chapters }
      : undefined,
  )
  if (listed.ok) return listed.value
  return listed.problem === 'signed_out' || listed.problem === 'not_found' ? { state: listed.problem } : null
}

/** Deletes the reader's quiz results in a book; it answers how many went. */
export const deleteQuizResults = (book: string) =>
  send<QuizResultsDeleted>(book, { action: 'delete' }, (answer) =>
    isCount(answer.deleted) ? { deleted: answer.deleted } : undefined,
  )
