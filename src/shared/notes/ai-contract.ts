import type { AskErrorCode } from '../ask/events.ts'
import type { PagePosition } from '../content/position.ts'
import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'

/** What a note's AI endpoint is asked: to read one page's handwriting, to summarise the note, or to make cards. */
export type NoteAiBody = { action: 'read'; pageId: string } | { action: 'summary' } | { action: 'cards' }

/** The text a model read from one page of a note. */
export interface PageText {
  pageId: string
  text: string
  /** The model that read it: a listed model's id, or the endpoint's model name. */
  model: string
  readAt: string
  /** False once the page has changed since it was read. */
  current: boolean
}

export interface NoteAiCard {
  front: string
  back: string
}

export type NoteAiAnswer =
  | { action: 'read'; text: PageText }
  | { action: 'summary'; summary: string; model: string }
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
  | AskErrorCode

export type NoteAiRefusal =
  | { error: Exclude<NoteAiErrorCode, 'rate' | 'unread'> }
  | { error: 'rate'; retryAt: string }
  /** Pages with ink and no current text: read them first. */
  | { error: 'unread'; pageIds: string[] }

/** The body, checked: a read names one page by its id, and a summary or cards name nothing else. */
export function parseNoteAiBody(value: unknown): NoteAiBody | null {
  if (!isObject(value)) return null
  if (value.action === 'read')
    return exactly(value, ['action', 'pageId']) && typeof value.pageId === 'string' && isUuid(value.pageId)
      ? { action: 'read', pageId: value.pageId }
      : null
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
