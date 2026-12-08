import { withoutMarkers } from '../ask/events.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { exactly, isObject } from '../lib/json-shape.ts'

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

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && codePointCount(value) <= max

function resultQuestion(value: unknown): QuizResultQuestion | null {
  if (!isObject(value) || !exactly(value, QUESTION_KEYS)) return null
  const { choices } = value
  if (!isText(value.question, RESULT_QUESTION_MAX) || !isIndex(value.answer) || !isIndex(value.picked)) return null
  if (!Array.isArray(choices) || choices.length !== 4 || !choices.every((c) => isText(c, RESULT_CHOICE_MAX)))
    return null
  if (new Set(choices).size !== 4) return null
  if (typeof value.why !== 'string') return null
  const why = withoutMarkers(value.why)
  if (codePointCount(why) > RESULT_WHY_MAX) return null
  return {
    question: value.question,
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
