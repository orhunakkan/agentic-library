import { type ChangeResult, post, sendChange } from '~/client/lib/post'
import { parseCitations } from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { isObject, isOneOf, isString } from '~/shared/lib/json-shape'
import {
  type QuizChapterView,
  type QuizResultSaved,
  type QuizResultsBody,
  type QuizResultsDeleted,
  type QuizResultsErrorCode,
  type QuizResultsState,
  quizResultsEndpoint,
  type ShortAnswerToMark,
  type ShortMark,
  type StudyGuideView,
} from '~/shared/quizzes/contract'
import type { QuizResultToSave } from './quiz-saves'

/** How a save, a list or a delete can be refused; only a mark, which calls a model, has more ways. */
const CODES = ['signed_out', 'not_found', 'invalid'] as const satisfies readonly QuizResultsErrorCode[]
export type QuizResultsResult<T> = ChangeResult<T, (typeof CODES)[number] | 'failed'>

const MARK_CODES = [
  ...CODES,
  'no_key',
  'limit',
  'refusal',
  'key_rejected',
  'billing',
  'busy',
  'too_long',
  'bad_format',
  'unreachable',
  'failed',
] as const satisfies readonly QuizResultsErrorCode[]
export type MarkProblem = (typeof MARK_CODES)[number]
export type MarkResult = { ok: true; value: ShortMark } | { ok: false; problem: MarkProblem; retryAt?: string }

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

const isLatest = (value: unknown): value is QuizChapterView['latest'] =>
  isObject(value) &&
  isString(value.id) &&
  isCount(value.correct) &&
  isCount(value.total) &&
  isCount(value.missed) &&
  isString(value.createdAt) &&
  isString(value.label)

const isChapter = (value: unknown): value is QuizChapterView =>
  isObject(value) &&
  isCount(value.chapterIndex) &&
  isString(value.chapterTitle) &&
  isCount(value.attempts) &&
  isLatest(value.latest) &&
  typeof value.canFollowUp === 'boolean'

/** The study guide in a list: null when there is none, as from a server that kept none, or it doesn't check out. */
function guideOf(value: unknown): StudyGuideView | null {
  if (!isObject(value) || !isString(value.text) || !isString(value.createdAt)) return null
  const citations = parseCitations(value.citations)
  if (!citations || (value.label !== null && !isString(value.label))) return null
  return {
    text: value.text,
    citations,
    label: value.label,
    createdAt: value.createdAt,
    outdated: value.outdated === true,
  }
}

const send = <T>(
  book: string,
  body: QuizResultsBody,
  pick: (answer: Record<string, unknown>) => T | undefined,
): Promise<QuizResultsResult<T>> => sendChange(quizResultsEndpoint(book).path, body, pick, CODES)

/** Keeps a finished quiz in the reader's account; it answers the id it is kept under. */
export const saveQuizResult = (book: string, result: QuizResultToSave) =>
  send<QuizResultSaved>(book, { action: 'save', ...result }, (answer) =>
    isString(answer.id) ? { id: answer.id } : undefined,
  )

/** The reader's quizzes in a book, a chapter at a time; null when they couldn't be read. */
export async function listQuizResults(book: string, position: PagePosition): Promise<QuizResultsState | null> {
  const listed = await send(book, { action: 'list', position }, (answer) =>
    answer.state === 'ready' && Array.isArray(answer.chapters) && answer.chapters.every(isChapter)
      ? { state: 'ready' as const, chapters: answer.chapters, guide: guideOf(answer.guide) }
      : undefined,
  )
  if (listed.ok) return listed.value
  return listed.problem === 'signed_out' || listed.problem === 'not_found' ? { state: listed.problem } : null
}

/** Deletes the reader's study guide for a book, and not its results. */
export const deleteStudyGuide = (book: string) =>
  send<QuizResultsDeleted>(book, { action: 'delete_guide' }, (answer) =>
    isCount(answer.deleted) ? { deleted: answer.deleted } : undefined,
  )

/** Deletes the reader's quiz results in a book, and its study guide; it answers how many results went. */
export const deleteQuizResults = (book: string) =>
  send<QuizResultsDeleted>(book, { action: 'delete' }, (answer) =>
    isCount(answer.deleted) ? { deleted: answer.deleted } : undefined,
  )

/**
 * Has a short answer marked by the reader's model. It reads its own answer, as a refusal past the limit says when to
 * try again; a request that never arrived, or was given up, is `failed`.
 */
export async function markAnswer(
  book: string,
  answer: Omit<ShortAnswerToMark, 'action'>,
  signal?: AbortSignal,
): Promise<MarkResult> {
  try {
    const response = await post(quizResultsEndpoint(book).path, { action: 'mark', ...answer }, signal)
    const body: unknown = await response.json()
    if (!isObject(body)) return { ok: false, problem: 'failed' }
    if (response.ok)
      return typeof body.right === 'boolean' && isString(body.feedback)
        ? { ok: true, value: { right: body.right, feedback: body.feedback } }
        : { ok: false, problem: 'failed' }
    const problem = isOneOf(body.error, MARK_CODES) ? body.error : 'failed'
    return { ok: false, problem, ...(isString(body.retryAt) ? { retryAt: body.retryAt } : {}) }
  } catch {
    return { ok: false, problem: 'failed' }
  }
}
