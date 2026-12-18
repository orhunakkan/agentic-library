import type { PagePosition } from '../content/position.ts'

export interface CitationLink {
  pageHref: string
  label: string
  citedText: string
}

export interface StudySource {
  position: PagePosition
  label: string
}

interface QuestionBase {
  question: string
  why: string
  citations: CitationLink[]
  source: StudySource
}

/** Multiple choice. It has no `kind`, as conversations and results saved before there were others have none. */
export interface ChoiceQuestion extends QuestionBase {
  kind?: undefined
  choices: [string, string, string, string]
  answer: 0 | 1 | 2 | 3
}

/** A sentence with one gap, `BLANK_GAP`, and what may fill it: the first is the one shown. */
export interface BlankQuestion extends QuestionBase {
  kind: 'blank'
  accepted: string[]
}

/** A question answered in a sentence or two, with what a right answer says. */
export interface ShortQuestion extends QuestionBase {
  kind: 'short'
  expected: string
  points: string[]
}

export type QuizQuestion = ChoiceQuestion | BlankQuestion | ShortQuestion

/** What marks the gap in a blank's sentence. */
export const BLANK_GAP = '____'
/** The most accepted answers a blank has, and the most points a short question has. */
export const ACCEPTED_MAX = 4
export const POINTS_MAX = 3

/** Whether a blank's sentence has exactly one gap. */
export function hasOneGap(question: string): boolean {
  const gaps = question.match(/_{3,}/g)
  return gaps?.length === 1 && gaps[0] === BLANK_GAP
}

export interface CardDraft {
  front: string
  back: string
  citations: CitationLink[]
  source: StudySource
}

export type StudySpan = 'chapter' | 'two'

/** Why a call to the reader's AI provider failed, as every feature that calls one passes it on to the browser. */
export const ASK_ERROR_CODES = [
  'key_rejected',
  'billing',
  'busy',
  'too_long',
  'bad_format',
  'unreachable',
  'failed',
] as const
export type AskErrorCode = (typeof ASK_ERROR_CODES)[number]

export type AskEvent =
  | { type: 'text'; text: string }
  | ({ type: 'citation' } & CitationLink)
  | { type: 'quiz'; span: StudySpan; questions: QuizQuestion[] }
  | { type: 'cards'; span: StudySpan; cards: CardDraft[] }
  | { type: 'done'; stop: string }
  | { type: 'error'; code: AskErrorCode }

export const MARKER_OPEN = String.fromCharCode(0xe000)
export const MARKER_CLOSE = String.fromCharCode(0xe001)

export const citationMarker = (index: number) => `${MARKER_OPEN}${index}${MARKER_CLOSE}`

const MARKER_CHARS = new RegExp(`[${MARKER_OPEN}${MARKER_CLOSE}]`, 'g')

export const cleanModelText = (text: string) => text.replace(MARKER_CHARS, '')

const MARKERS = new RegExp(`${MARKER_OPEN}\\d*${MARKER_CLOSE}`, 'g')

export const withoutMarkers = (text: string) => cleanModelText(text.replace(MARKERS, ''))
