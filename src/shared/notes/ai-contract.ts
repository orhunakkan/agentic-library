import type { AskErrorCode } from '../ask/events.ts'
import type { PagePosition } from '../content/position.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject } from '../lib/json-shape.ts'
import { isPageId, isRevision } from './contract.ts'
import { NOTE_ANSWER_MAX, NOTE_QUESTION_MAX, NOTE_TURNS_MAX } from './limits.ts'
import { cleanPageText, isPageTextTooLong } from './page-text.ts'

/** A page's text as the reader typed it. An empty one removes the text the page has. */
export interface PageTextCorrection {
  pageId: string
  text: string
  /** The page's text the reader saw when they saved, or null for none: over any other, the correction is refused. */
  basedOn: string | null
  /** The note's revision the reader saw: their word that the text matches the page as it was then. */
  revision: number
}

/** A question about a note and its answer, sent with the next question so that it can follow them up. */
export interface NoteTurn {
  question: string
  answer: string
}

export interface NoteQuestion {
  question: string
  /** The turns before it, oldest first. */
  turns: NoteTurn[]
}

/**
 * What a note's AI endpoint is asked: to read one page's handwriting, to summarise the note, to make cards, or to
 * answer a question from the note's text; and, with no call to a model, to keep the reader's own text of a page, or to drop it for the one read since.
 */
export type NoteAiBody =
  | { action: 'read'; pageId: string }
  | { action: 'summary' }
  | { action: 'cards' }
  | ({ action: 'ask' } & NoteQuestion)
  | ({ action: 'correct' } & PageTextCorrection)
  | { action: 'drop-own'; pageId: string }

/** The text of one page of a note: what a model read from it, or what the reader typed. */
export interface PageText {
  pageId: string
  text: string
  /** The model that last read it: a listed model's id, or the endpoint's model name. Null for one only ever typed. */
  model: string | null
  readAt: string
  /** False once the page has changed since it was read or corrected. */
  current: boolean
  /** What the reader last typed for the page, kept when it is read again. While `text` is the same, it is theirs. */
  own: { text: string; at: string } | null
}

export interface NoteAiCard {
  front: string
  back: string
}

export type NoteAiAnswer =
  | { action: 'read'; text: PageText }
  /** The text kept, or null once it is removed. */
  | { action: 'correct'; text: PageText | null }
  | { action: 'drop-own'; text: PageText }
  | { action: 'summary'; summary: string; model: string }
  /** An answer in plain text, and the numbers of the pages it came from, in order, as they were when it was asked. */
  | { action: 'ask'; answer: string; pages: number[]; model: string }
  | {
      action: 'cards'
      cards: NoteAiCard[]
      /** The book the note is attached to, which the cards are saved to. */
      book: { slug: string; title: string }
      /** The note's place in that book, which each card's page is. */
      position: PagePosition
      model: string
    }

export type NoteAiErrorCode =
  | 'signed_out'
  | 'not_found'
  | 'invalid'
  | 'no_key'
  | 'empty'
  | 'unread'
  | 'no_book'
  | 'no_vision'
  | 'rate'
  | 'conflict'
  | 'changed'
  | 'limited'
  | AskErrorCode

export type NoteAiRefusal =
  | { error: Exclude<NoteAiErrorCode, 'rate' | 'unread' | 'changed' | 'limited'> }
  /** Past the hour's uses of AI. */
  | { error: 'rate'; retryAt: string }
  /** Past the minute's saves. */
  | { error: 'limited'; retryAt: string }
  /** A correction based on another text than the page has: the one it has now, or null for none. */
  | { error: 'changed'; text: PageText | null }
  /** Pages with ink and no current text: read them first. */
  | { error: 'unread'; pageIds: string[] }

/** A correction, its text cleaned as it will be kept; one longer than a page keeps is refused, never cut. */
function parseCorrection(value: Record<string, unknown>): PageTextCorrection | null {
  const { pageId, text, basedOn, revision } = value
  if (!exactly(value, ['action', 'pageId', 'text', 'basedOn', 'revision'])) return null
  if (!isPageId(pageId) || !isRevision(revision) || typeof text !== 'string') return null
  if (basedOn !== null && (typeof basedOn !== 'string' || isPageTextTooLong(basedOn))) return null
  const clean = cleanPageText(text)
  return isPageTextTooLong(clean) ? null : { pageId, text: clean, basedOn, revision }
}

/** A question as it is sent, trimmed, or null when it is empty or longer than a question may be. */
function questionOf(value: unknown): string | null {
  const question = typeof value === 'string' ? value.trim() : ''
  return question !== '' && codePointCount(question) <= NOTE_QUESTION_MAX ? question : null
}

/** A question with at most six turns before it. */
function parseQuestion(value: Record<string, unknown>): NoteQuestion | null {
  const question = questionOf(value.question)
  if (!exactly(value, ['action', 'question', 'turns']) || question === null) return null
  if (!Array.isArray(value.turns) || value.turns.length > NOTE_TURNS_MAX) return null
  const turns: NoteTurn[] = []
  for (const turn of value.turns) {
    if (!isObject(turn) || !exactly(turn, ['question', 'answer']) || typeof turn.answer !== 'string') return null
    const asked = questionOf(turn.question)
    if (asked === null || codePointCount(turn.answer) > NOTE_ANSWER_MAX) return null
    turns.push({ question: asked, answer: turn.answer })
  }
  return { question, turns }
}

/** The body, checked: a read or a drop names one page by its id, and a summary or cards name nothing else. */
export function parseNoteAiBody(value: unknown): NoteAiBody | null {
  if (!isObject(value)) return null
  if (value.action === 'read' || value.action === 'drop-own')
    return exactly(value, ['action', 'pageId']) && isPageId(value.pageId)
      ? { action: value.action, pageId: value.pageId }
      : null
  if (value.action === 'correct') {
    const correction = parseCorrection(value)
    return correction && { action: 'correct', ...correction }
  }
  if (value.action === 'ask') {
    const question = parseQuestion(value)
    return question && { action: 'ask', ...question }
  }
  if (value.action === 'summary' || value.action === 'cards')
    return exactly(value, ['action']) ? { action: value.action } : null
  return null
}

/** A note's AI endpoint, under the reader's account. */
export const noteAi = (id: string) =>
  endpoint<NoteAiBody, NoteAiAnswer, NoteAiRefusal>()({
    path: `/account/notes/${encodeURIComponent(id)}/ai`,
    parse: parseNoteAiBody,
  })
