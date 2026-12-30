import { parseListenHref } from '../audiobooks/listening-place.ts'
import { type PagePosition, parsePosition } from '../content/position.ts'
import { cutAtWord } from '../lib/cut-at-word.ts'
import { isObject, isOneOf, isString } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'
import {
  ACCEPTED_MAX,
  type BlankQuestion,
  type CardDraft,
  type ChoiceQuestion,
  type CitationLink,
  hasOneGap,
  POINTS_MAX,
  type ShortQuestion,
  type StudySource,
  type StudySpan,
} from './events.ts'

/**
 * An Ask conversation as the panel shows it, the browser keeps it and the account stores it. One parser checks it on
 * both sides, so the server keeps exactly what the panel can show.
 */

export type ThreadCitation = CitationLink

const MARKERS = ['match', 'model', 'reader'] as const
/** What marked a written answer: the browser's comparison, the reader's model, or the reader. */
export type MarkedBy = (typeof MARKERS)[number]

/**
 * A written question's answer and mark. `given` is null until it is answered and '' for "I don't know"; `right` and
 * `markedBy` are null together until it is marked.
 */
export interface WrittenAnswer {
  given: string | null
  right: boolean | null
  markedBy: MarkedBy | null
  feedback: string | null
}

export type ThreadChoice = ChoiceQuestion & { picked: number | null }
export type ThreadWritten = (BlankQuestion | ShortQuestion) & WrittenAnswer
export type ThreadQuestion = ThreadChoice | ThreadWritten

export interface ThreadQuiz {
  kind: 'quiz'
  span: StudySpan
  questions: ThreadQuestion[]
  /** The reader's place the quiz was asked from. A quiz from before results were kept has none, and isn't saved. */
  upTo?: PagePosition
  /** The id its result is saved under, chosen when the quiz arrives, so a save tried again keeps one. */
  resultId?: string
  /** Set once the account holds the result. */
  saved?: true
  /** The result of the quiz this one followed up, on what the reader missed in it. */
  followUpOf?: string
}

export type ThreadStudy = ThreadQuiz | { kind: 'cards'; span: StudySpan; cards: CardDraft[] }

export interface ThreadTurn {
  role: 'user' | 'assistant'
  text: string
  citations: ThreadCitation[]
  at: number
  stopped?: true
  study?: ThreadStudy
}

export interface Thread {
  v: 1
  wholeBook: boolean
  /** Tutor mode: questions in this conversation are answered with questions and hints. Absent when off. */
  tutor?: true
  turns: ThreadTurn[]
}

/** The most turns a conversation kept in the account holds; the oldest go first. */
export const THREAD_TURNS_MAX = 100

/**
 * The most a conversation saved to the account may take as JSON, in UTF-8 bytes: under the endpoint's 512 KB body
 * limit, with room for the rest of the body. A long answer can take tens of kilobytes, so 100 turns may not fit.
 */
export const THREAD_BYTES_MAX = 480 * 1024

/** The longest title of a conversation, in characters. */
export const THREAD_TITLE_MAX = 120

/** A page of the reader, or a time in one of the reader's audiobooks: the only places an answer links to. */
const isCited = (href: string) => href.startsWith('/read/') || parseListenHref(href) !== null

function citation(rawCitation: unknown): ThreadCitation | null {
  if (!isObject(rawCitation)) return null
  if (
    !isString(rawCitation.pageHref) ||
    !isCited(rawCitation.pageHref) ||
    !isString(rawCitation.label) ||
    !isString(rawCitation.citedText)
  )
    return null
  return { pageHref: rawCitation.pageHref, label: rawCitation.label, citedText: rawCitation.citedText }
}

const isIndex = (v: unknown): v is 0 | 1 | 2 | 3 => v === 0 || v === 1 || v === 2 || v === 3

function all<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null
  const out = value.map(parse)
  return out.every((item) => item !== null) ? out : null
}

/** A list of citations, or null when any doesn't check out, as an answer's markers count them by place. */
export const parseCitations = (value: unknown) => all(value, citation)

function source(value: unknown): StudySource | null {
  if (!isObject(value) || !isString(value.label)) return null
  const at = parsePosition(value.position)
  return at && { position: at, label: value.label }
}

/** One to `max` texts, or null. */
const texts = (value: unknown, max: number): string[] | null =>
  Array.isArray(value) && value.length >= 1 && value.length <= max && value.every(isString) ? value : null

/** A written question's answer: marked only once it is given, and by someone. */
function writtenAnswer({ given, right, markedBy, feedback }: Record<string, unknown>): WrittenAnswer | null {
  if ((given !== null && !isString(given)) || (feedback !== null && !isString(feedback))) return null
  if (right === null && markedBy === null) return { given, right, markedBy, feedback }
  if (given === null || typeof right !== 'boolean' || !isOneOf(markedBy, MARKERS)) return null
  return { given, right, markedBy, feedback }
}

interface QuestionCommon {
  question: string
  why: string
  citations: ThreadCitation[]
  source: StudySource
}

function parseChoiceQuestion(rawQuestion: Record<string, unknown>, common: QuestionCommon): ThreadChoice | null {
  const { choices, answer, picked } = rawQuestion
  if (!isIndex(answer) || (picked !== null && !isIndex(picked))) return null
  if (!Array.isArray(choices) || choices.length !== 4 || !choices.every(isString)) return null
  return { ...common, choices: choices as ThreadChoice['choices'], answer, picked }
}

function parseWrittenQuestion(rawQuestion: Record<string, unknown>, common: QuestionCommon): ThreadWritten | null {
  const written = writtenAnswer(rawQuestion)
  if (!written) return null
  if (rawQuestion.kind === 'blank') {
    const accepted = texts(rawQuestion.accepted, ACCEPTED_MAX)
    return accepted && hasOneGap(common.question) ? { ...common, kind: 'blank', accepted, ...written } : null
  }
  if (rawQuestion.kind !== 'short' || !isString(rawQuestion.expected)) return null
  const points = texts(rawQuestion.points, POINTS_MAX)
  return points && { ...common, kind: 'short', expected: rawQuestion.expected, points, ...written }
}

function question(rawQuestion: unknown): ThreadQuestion | null {
  if (!isObject(rawQuestion) || !isString(rawQuestion.question) || !isString(rawQuestion.why)) return null
  const cited = parseCitations(rawQuestion.citations)
  const from = source(rawQuestion.source)
  if (!cited || !from) return null
  const common: QuestionCommon = {
    question: rawQuestion.question,
    why: rawQuestion.why,
    citations: cited,
    source: from,
  }
  if (rawQuestion.kind === undefined) return parseChoiceQuestion(rawQuestion, common)
  return parseWrittenQuestion(rawQuestion, common)
}

function card(value: unknown): CardDraft | null {
  if (!isObject(value) || !isString(value.front) || !isString(value.back)) return null
  const cited = parseCitations(value.citations)
  const from = source(value.source)
  return cited && from ? { front: value.front, back: value.back, citations: cited, source: from } : null
}

function parseThreadQuiz(value: Record<string, unknown>, span: StudySpan): ThreadQuiz | null {
  const questions = all(value.questions, question)
  if (!questions?.length) return null
  const upTo = parsePosition(value.upTo)
  const idOf = (id: unknown) => (isString(id) && isUuid(id) ? id : null)
  const resultId = idOf(value.resultId)
  const followUpOf = idOf(value.followUpOf)
  return {
    kind: 'quiz',
    span,
    questions,
    ...(upTo ? { upTo } : {}),
    ...(resultId ? { resultId } : {}),
    ...(value.saved === true ? { saved: true } : {}),
    ...(followUpOf ? { followUpOf } : {}),
  }
}

function study(value: unknown): ThreadStudy | null {
  if (!isObject(value) || (value.span !== 'chapter' && value.span !== 'two')) return null
  if (value.kind === 'quiz') return parseThreadQuiz(value, value.span)
  if (value.kind === 'cards') {
    const cards = all(value.cards, card)
    return cards?.length ? { kind: 'cards', span: value.span, cards } : null
  }
  return null
}

function turn(rawTurn: unknown): ThreadTurn | null {
  if (!isObject(rawTurn)) return null
  if (
    (rawTurn.role !== 'user' && rawTurn.role !== 'assistant') ||
    !isString(rawTurn.text) ||
    typeof rawTurn.at !== 'number'
  )
    return null
  const cited = Array.isArray(rawTurn.citations) ? rawTurn.citations.map(citation).filter((c) => c !== null) : []
  const parsed = rawTurn.study === undefined ? undefined : study(rawTurn.study)
  if (parsed === null) return null
  return {
    role: rawTurn.role,
    text: rawTurn.text,
    citations: cited,
    at: rawTurn.at,
    ...(rawTurn.stopped === true ? { stopped: true } : {}),
    ...(parsed ? { study: parsed } : {}),
  }
}

/**
 * A parsed JSON value as a thread: null when it isn't one (not an object, another version, no list of turns). A turn
 * that doesn't check out is dropped and the rest kept, and only the last THREAD_TURNS_MAX turns are kept.
 */
export function parseThreadValue(value: unknown): Thread | null {
  if (!isObject(value) || value.v !== 1 || !Array.isArray(value.turns)) return null
  const turns = value.turns.map(turn).filter((t) => t !== null)
  return {
    v: 1,
    wholeBook: value.wholeBook === true,
    ...(value.tutor === true ? { tutor: true } : {}),
    turns: turns.slice(-THREAD_TURNS_MAX),
  }
}

const QUOTE_OPEN = '“'
const QUOTE_CLOSE = '”\n\n'

/** A question as the thread shows it, pending or saved: the passage it asks about, in quotes, above it. */
export const questionWithQuote = (question: string, quote: string | null) =>
  quote ? `${QUOTE_OPEN}${quote}${QUOTE_CLOSE}${question}` : question

/**
 * The question of a user turn, without the quoted passage `questionWithQuote` puts before it. The passage can hold a
 * closing quote and a blank line of its own, so the split is at the last one.
 */
export function questionOf(text: string): string {
  if (!text.startsWith(QUOTE_OPEN)) return text
  const end = text.lastIndexOf(QUOTE_CLOSE)
  return end < 0 ? text : text.slice(end + QUOTE_CLOSE.length)
}

/** A conversation's title: its first question, without its passage, folded and cut at a word to THREAD_TITLE_MAX. */
export function threadTitle(thread: Thread): string {
  const first = thread.turns.find((t) => t.role === 'user')
  const text = first ? questionOf(first.text).replace(/\s+/gu, ' ').trim() : ''
  return text ? cutAtWord(text, THREAD_TITLE_MAX) : 'Conversation'
}

const encoder = new TextEncoder()
const sizeOf = (thread: Thread) => encoder.encode(JSON.stringify(thread)).length

/**
 * The thread as the account can take it: its last THREAD_TURNS_MAX turns, then without its oldest turns until it fits
 * in THREAD_BYTES_MAX. The thread itself when it already fits.
 */
export function fitThread(thread: Thread): Thread {
  let fitted =
    thread.turns.length > THREAD_TURNS_MAX ? { ...thread, turns: thread.turns.slice(-THREAD_TURNS_MAX) } : thread
  while (fitted.turns.length > 1 && sizeOf(fitted) > THREAD_BYTES_MAX)
    fitted = { ...fitted, turns: fitted.turns.slice(1) }
  return fitted
}
