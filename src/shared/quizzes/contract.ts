import {
  ACCEPTED_MAX,
  type AskErrorCode,
  type BlankQuestion,
  type ChoiceQuestion,
  type CitationLink,
  hasOneGap,
  POINTS_MAX,
  type ShortQuestion,
  type StudySpan,
  withoutMarkers,
} from '../ask/events.ts'
import type { MarkedBy } from '../ask/thread.ts'
import { type PagePosition, parsePosition } from '../content/position.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject, isOneOf } from '../lib/json-shape.ts'
import { parseUuid } from '../uuid.ts'

/** A question as a result keeps it: without its citations and source, and its why without their markers. */
type Kept<Q> = Omit<Q, 'citations' | 'source'>

/** A written answer's mark in a result. "I don't know" is a `given` of '', wrong, and marked by the reader. */
interface KeptAnswer<M extends MarkedBy> {
  given: string
  right: boolean
  markedBy: M
  feedback: string | null
}

/** One question of a finished quiz as the account keeps it: as asked, with the reader's answer. */
export type QuizResultQuestion =
  | (Kept<ChoiceQuestion> & { picked: 0 | 1 | 2 | 3 })
  | (Kept<BlankQuestion> & KeptAnswer<'match' | 'reader'>)
  | (Kept<ShortQuestion> & KeptAnswer<'model' | 'reader'>)

/** Whether the reader got a question of a result right. */
export const isRightResult = (question: QuizResultQuestion) =>
  question.kind ? question.right : question.picked === question.answer

/** A question's right answer in words, whatever its type: a blank's is the first accepted one. */
export function rightAnswerOf(
  question:
    | Pick<ChoiceQuestion, 'kind' | 'choices' | 'answer'>
    | Pick<BlankQuestion, 'kind' | 'accepted'>
    | Pick<ShortQuestion, 'kind' | 'expected'>,
): string {
  if (question.kind === 'blank') return question.accepted[0] ?? ''
  if (question.kind === 'short') return question.expected
  return question.choices[question.answer]
}

/** The most questions a result holds: twice a quiz's five, with room for a longer one. */
export const RESULT_QUESTIONS_MAX = 10
/** The longest question, choice and why a result keeps, in characters. */
export const RESULT_QUESTION_MAX = 500
export const RESULT_CHOICE_MAX = 300
export const RESULT_WHY_MAX = 1_000
/** The longest text of each part of a written question and its answer, in characters. */
export const ACCEPTED_CHARS = 80
export const EXPECTED_CHARS = 400
export const POINT_CHARS = 120
export const GIVEN_BLANK_CHARS = 100
export const GIVEN_SHORT_CHARS = 500
export const FEEDBACK_CHARS = 400

const CHOICE_KEYS = ['question', 'choices', 'answer', 'picked', 'why'] as const
const ANSWER_KEYS = ['kind', 'question', 'given', 'right', 'markedBy', 'feedback', 'why'] as const

const isIndex = (value: unknown): value is 0 | 1 | 2 | 3 => value === 0 || value === 1 || value === 2 || value === 3

/** A text without NUL characters, which the account's jsonb can't store; a model's JSON answer can hold one. */
const withoutNul = (text: string) => text.replaceAll('\u0000', '')

/** A non-empty text within `max` characters, without NUL characters; null when it isn't one. */
function textOf(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = withoutNul(value)
  return text.trim() !== '' && codePointCount(text) <= max ? text : null
}

/** One to `max` non-empty texts of at most `chars` characters each, or null. */
function textsOf(value: unknown, max: number, chars: number): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) return null
  const texts = value.map((item) => textOf(item, chars))
  return texts.every((text) => text !== null) ? texts : null
}

/** A written answer marked by one of `markers`, or null. No answer at all is "I don't know", never right. */
function keptAnswer<M extends MarkedBy>(
  { given, right, markedBy, feedback }: Record<string, unknown>,
  chars: number,
  markers: readonly M[],
): KeptAnswer<M> | null {
  if (typeof given !== 'string' || typeof right !== 'boolean' || !isOneOf(markedBy, markers)) return null
  const said = withoutNul(given)
  if (codePointCount(said) > chars) return null
  if (!said.trim() && (right || markedBy !== 'reader')) return null
  const reason = feedback === null ? null : textOf(feedback, FEEDBACK_CHARS)
  if (feedback !== null && reason === null) return null
  return { given: said, right, markedBy, feedback: reason }
}

function blankResultQuestion(value: Record<string, unknown>, question: string, why: string): QuizResultQuestion | null {
  if (!exactly(value, [...ANSWER_KEYS, 'accepted'])) return null
  const accepted = textsOf(value.accepted, ACCEPTED_MAX, ACCEPTED_CHARS)
  const answer = keptAnswer(value, GIVEN_BLANK_CHARS, ['match', 'reader'])
  return accepted && answer && hasOneGap(question) ? { kind: 'blank', question, accepted, ...answer, why } : null
}

function shortResultQuestion(value: Record<string, unknown>, question: string, why: string): QuizResultQuestion | null {
  if (!exactly(value, [...ANSWER_KEYS, 'expected', 'points'])) return null
  const points = textsOf(value.points, POINTS_MAX, POINT_CHARS)
  const expected = textOf(value.expected, EXPECTED_CHARS)
  const answer = keptAnswer(value, GIVEN_SHORT_CHARS, ['model', 'reader'])
  return points && expected && answer ? { kind: 'short', question, expected, points, ...answer, why } : null
}

function choiceResultQuestion(
  value: Record<string, unknown>,
  question: string,
  why: string,
): QuizResultQuestion | null {
  if (!exactly(value, CHOICE_KEYS) || !isIndex(value.answer) || !isIndex(value.picked)) return null
  const choices = textsOf(value.choices, 4, RESULT_CHOICE_MAX)
  if (choices?.length !== 4 || new Set(choices).size !== 4) return null
  return {
    question,
    choices: choices as ChoiceQuestion['choices'],
    answer: value.answer,
    picked: value.picked,
    why,
  }
}

function resultQuestion(value: unknown): QuizResultQuestion | null {
  if (!isObject(value) || typeof value.why !== 'string') return null
  const question = textOf(value.question, RESULT_QUESTION_MAX)
  const why = withoutNul(withoutMarkers(value.why))
  if (!question || codePointCount(why) > RESULT_WHY_MAX) return null
  if (value.kind === 'blank') return blankResultQuestion(value, question, why)
  if (value.kind === 'short') return shortResultQuestion(value, question, why)
  return choiceResultQuestion(value, question, why)
}

/**
 * A finished quiz's questions, as the browser sends them and the account stores them: 1 to RESULT_QUESTIONS_MAX, each
 * answered and, when the answer was written, marked. Null when any question doesn't check out.
 */
export function parseResultQuestions(value: unknown): QuizResultQuestion[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > RESULT_QUESTIONS_MAX) return null
  const questions = value.map(resultQuestion)
  return questions.every((q) => q !== null) ? questions : null
}

/**
 * What the Ask panel asks of a book's quiz results. `list` takes the reader's page, as a follow-up can't reach past
 * it; `save` takes the page the quiz was asked from and an id the browser chose, so a save tried again keeps one;
 * `mark` takes a short question with the reader's answer, and the page it was drawn from.
 */
export type QuizResultsBody =
  | { action: 'list'; position: PagePosition }
  | {
      action: 'save'
      id: string
      upTo: PagePosition
      span: StudySpan
      questions: QuizResultQuestion[]
      followUpOf: string | null
    }
  /** Every result in the book, and its study guide. */
  | { action: 'delete' }
  | { action: 'delete_guide' }
  | ShortAnswerToMark

export interface ShortAnswerToMark {
  action: 'mark'
  question: string
  expected: string
  points: string[]
  position: PagePosition
  given: string
}

/** A short answer's mark: right or not, and why, in a sentence or two. */
export interface ShortMark {
  right: boolean
  feedback: string
}

/** One chapter's quizzes, as "Your quizzes in this book" lists them. */
export interface QuizChapterView {
  /** From 0. */
  chapterIndex: number
  chapterTitle: string
  attempts: number
  /** The newest result on this chapter; `label` is its page's label. */
  latest: { id: string; correct: number; total: number; missed: number; createdAt: string; label: string }
  /** Whether "Quiz me on what I missed" can run: something was missed, at or before the reader's page. */
  canFollowUp: boolean
}

/** The study guide kept for a book, as an answer is shown: its text, with a marker where each citation goes. */
export interface StudyGuideView {
  text: string
  citations: CitationLink[]
  /** The label of the page it was written up to; null when a re-import took that page away. */
  label: string | null
  createdAt: string
  /** Whether a quiz has been finished since. */
  outdated: boolean
}

export interface QuizResultsReady {
  state: 'ready'
  /** In reading order. */
  chapters: QuizChapterView[]
  guide: StudyGuideView | null
}

/** The list as the panel reads it: the server's answer, or why there is none. */
export type QuizResultsState = QuizResultsReady | { state: 'signed_out' } | { state: 'not_found' }

export interface QuizResultSaved {
  id: string
}

export interface QuizResultsDeleted {
  deleted: number
}

export type QuizResultsAnswer = QuizResultsReady | QuizResultSaved | QuizResultsDeleted | ShortMark

/** How the endpoint refuses. From `no_key` on, only a mark is refused so. */
export type QuizResultsErrorCode =
  | 'signed_out'
  | 'not_found'
  | 'invalid'
  | 'no_key'
  | 'limit'
  | 'refusal'
  | AskErrorCode

export type QuizResultsRefusal =
  | { error: Exclude<QuizResultsErrorCode, 'limit'> }
  /** Past the reader's hourly Ask limit, which a mark counts towards. */
  | { error: 'limit'; retryAt: string }

const isSpan = (value: unknown): value is StudySpan => value === 'chapter' || value === 'two'

function shortAnswer(value: Record<string, unknown>): ShortAnswerToMark | null {
  if (!exactly(value, ['action', 'question', 'expected', 'points', 'position', 'given'])) return null
  const question = textOf(value.question, RESULT_QUESTION_MAX)
  const expected = textOf(value.expected, EXPECTED_CHARS)
  const points = textsOf(value.points, POINTS_MAX, POINT_CHARS)
  const position = parsePosition(value.position)
  const given = textOf(value.given, GIVEN_SHORT_CHARS)
  return question && expected && points && position && given
    ? { action: 'mark', question, expected, points, position, given }
    : null
}

function saveQuizBody(value: Record<string, unknown>): Extract<QuizResultsBody, { action: 'save' }> | null {
  if (!exactly(value, ['action', 'id', 'upTo', 'span', 'questions', 'followUpOf'])) return null
  const id = parseUuid(value.id)
  const upTo = parsePosition(value.upTo)
  const questions = parseResultQuestions(value.questions)
  const followUpOf = value.followUpOf === null ? null : parseUuid(value.followUpOf)
  if (!id || !upTo || !isSpan(value.span) || !questions || (value.followUpOf !== null && !followUpOf)) return null
  return { action: 'save', id, upTo, span: value.span, questions, followUpOf }
}

/** The body checked: a known action with exactly the fields it takes. */
export function parseQuizResultsBody(value: unknown): QuizResultsBody | null {
  if (!isObject(value)) return null
  const { action } = value
  if (action === 'delete' || action === 'delete_guide') return exactly(value, ['action']) ? { action } : null
  if (action === 'list') {
    const position = exactly(value, ['action', 'position']) ? parsePosition(value.position) : null
    return position && { action, position }
  }
  if (action === 'mark') return shortAnswer(value)
  if (action === 'save') return saveQuizBody(value)
  return null
}

/** A book's quiz results, under the reader's account. */
export const quizResultsEndpoint = (book: string) =>
  endpoint<QuizResultsBody, QuizResultsAnswer, QuizResultsRefusal>()({
    path: `/account/quizzes/${encodeURIComponent(book)}`,
    parse: parseQuizResultsBody,
  })
