import { type StudySpan, withoutMarkers } from '../ask/events.ts'
import { type PagePosition, parsePosition } from '../content/position.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'

/** One question of a finished quiz as the account keeps it: as asked, with the reader's choice. */
export interface QuizResultQuestion {
  question: string
  choices: [string, string, string, string]
  answer: 0 | 1 | 2 | 3
  picked: 0 | 1 | 2 | 3
  /** Why the answer is right, without its citation markers. */
  why: string
}

/** The most questions a result holds: twice a quiz's five, with room for a longer one. */
export const RESULT_QUESTIONS_MAX = 10
/** The longest question, choice and why a result keeps, in characters. */
export const RESULT_QUESTION_MAX = 500
export const RESULT_CHOICE_MAX = 300
export const RESULT_WHY_MAX = 1_000

const QUESTION_KEYS = ['question', 'choices', 'answer', 'picked', 'why'] as const

const isIndex = (value: unknown): value is 0 | 1 | 2 | 3 => value === 0 || value === 1 || value === 2 || value === 3

/** A text without NUL characters, which the account's jsonb can't store; a model's JSON answer can hold one. */
const withoutNul = (text: string) => text.replaceAll('\u0000', '')

/** A non-empty text within `max` characters, without NUL characters; null when it isn't one. */
function textOf(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = withoutNul(value)
  return text.trim() !== '' && codePointCount(text) <= max ? text : null
}

function resultQuestion(value: unknown): QuizResultQuestion | null {
  if (!isObject(value) || !exactly(value, QUESTION_KEYS)) return null
  const question = textOf(value.question, RESULT_QUESTION_MAX)
  if (!question || !isIndex(value.answer) || !isIndex(value.picked)) return null
  if (!Array.isArray(value.choices) || value.choices.length !== 4) return null
  const choices = value.choices.map((c) => textOf(c, RESULT_CHOICE_MAX))
  if (!choices.every((c) => c !== null) || new Set(choices).size !== 4) return null
  if (typeof value.why !== 'string') return null
  const why = withoutNul(withoutMarkers(value.why))
  if (codePointCount(why) > RESULT_WHY_MAX) return null
  return {
    question,
    choices: choices as QuizResultQuestion['choices'],
    answer: value.answer,
    picked: value.picked,
    why,
  }
}

/**
 * A finished quiz's questions, as the browser sends them and the account stores them: 1 to RESULT_QUESTIONS_MAX, each
 * with four different choices and a pick. Null when any question doesn't check out.
 */
export function parseResultQuestions(value: unknown): QuizResultQuestion[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > RESULT_QUESTIONS_MAX) return null
  const questions = value.map(resultQuestion)
  return questions.every((q) => q !== null) ? questions : null
}

/**
 * What the Ask panel asks of a book's quiz results. `list` takes the reader's page, as a follow-up can't reach past
 * it; `save` takes the page the quiz was asked from and an id the browser chose, so a save tried again keeps one.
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
  | { action: 'delete' }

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

export interface QuizResultsReady {
  state: 'ready'
  /** In reading order. */
  chapters: QuizChapterView[]
}

/** The list as the panel reads it: the server's answer, or why there is none. */
export type QuizResultsState = QuizResultsReady | { state: 'signed_out' } | { state: 'not_found' }

export interface QuizResultSaved {
  id: string
}

export interface QuizResultsDeleted {
  deleted: number
}

export type QuizResultsAnswer = QuizResultsReady | QuizResultSaved | QuizResultsDeleted

export type QuizResultsErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'failed'

/** An id as the server keeps it: a UUID, lower-cased. */
function idOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.toLowerCase()
  return isUuid(id) ? id : null
}

const isSpan = (value: unknown): value is StudySpan => value === 'chapter' || value === 'two'

/** The body checked: a known action with exactly the fields it takes. */
export function parseQuizResultsBody(value: unknown): QuizResultsBody | null {
  if (!isObject(value)) return null
  const { action } = value
  if (action === 'delete') return exactly(value, ['action']) ? { action } : null
  if (action === 'list') {
    const position = exactly(value, ['action', 'position']) ? parsePosition(value.position) : null
    return position && { action, position }
  }
  if (action !== 'save' || !exactly(value, ['action', 'id', 'upTo', 'span', 'questions', 'followUpOf'])) return null
  const id = idOf(value.id)
  const upTo = parsePosition(value.upTo)
  const questions = parseResultQuestions(value.questions)
  const followUpOf = value.followUpOf === null ? null : idOf(value.followUpOf)
  if (!id || !upTo || !isSpan(value.span) || !questions || (value.followUpOf !== null && !followUpOf)) return null
  return { action, id, upTo, span: value.span, questions, followUpOf }
}

/** A book's quiz results, under the reader's account. */
export const quizResultsEndpoint = (book: string) =>
  endpoint<QuizResultsBody, QuizResultsAnswer, { error: QuizResultsErrorCode }>()({
    path: `/account/quizzes/${encodeURIComponent(book)}`,
    parse: parseQuizResultsBody,
  })
