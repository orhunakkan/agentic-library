import { type PagePosition, parsePosition } from '~/shared/content/position'
import { isInt, isObject, isString } from '~/shared/lib/json-shape'
import {
  type NoteAiAnswer,
  type NoteAiBody,
  type NoteAiCard,
  type NoteQuestion,
  noteAi,
  type PageText,
  type PageTextCorrection,
} from '~/shared/notes/ai-contract'

/** Refusals that carry nothing more than their code. */
const PLAIN = [
  'signed_out',
  'not_found',
  'invalid',
  'no_key',
  'empty',
  'no_book',
  'no_vision',
  'conflict',
  'key_rejected',
  'billing',
  'busy',
  'too_long',
  'bad_format',
  'unreachable',
  'failed',
] as const

/**
 * Why a note AI request didn't go through: a refusal's code, `offline` when it never arrived, `stopped` when the
 * reader stopped it, or `failed`.
 */
export type NoteAiProblem = (typeof PLAIN)[number] | 'offline' | 'stopped'

export type NoteAiFailure =
  | { ok: false; problem: NoteAiProblem }
  /** The hour's limit, and when the next use is allowed. */
  | { ok: false; problem: 'rate'; retryAt: string }
  /** The minute's limit on note saves, and when the next is allowed. */
  | { ok: false; problem: 'limited'; retryAt: string }
  /** The page's text isn't the one a correction was based on: the one it has now, or null for none. */
  | { ok: false; problem: 'changed'; text: PageText | null }
  /** Pages with ink and no current text, which a summary or cards need read first. */
  | { ok: false; problem: 'unread'; pageIds: string[] }

export type NoteAiResult<T> = { ok: true; value: T } | NoteAiFailure

const isPlain = (value: unknown): value is (typeof PLAIN)[number] => PLAIN.some((code) => code === value)

/** Reads a refusal's body by its code; one this client doesn't know, or one missing what its code carries, is failed. */
function refusal(body: unknown): NoteAiFailure {
  if (!isObject(body)) return { ok: false, problem: 'failed' }
  if (body.error === 'rate' || body.error === 'limited')
    return isString(body.retryAt)
      ? { ok: false, problem: body.error, retryAt: body.retryAt }
      : { ok: false, problem: 'failed' }
  if (body.error === 'changed') {
    const text = textOrNone(body.text)
    return text === undefined ? { ok: false, problem: 'failed' } : { ok: false, problem: 'changed', text }
  }
  if (body.error === 'unread')
    return Array.isArray(body.pageIds) && body.pageIds.every(isString)
      ? { ok: false, problem: 'unread', pageIds: body.pageIds }
      : { ok: false, problem: 'failed' }
  return { ok: false, problem: isPlain(body.error) ? body.error : 'failed' }
}

/** Sends one request to the note's AI endpoint and reads its answer as unknown, `pick` checking a success's body. */
async function ask<T>(
  id: string,
  body: NoteAiBody,
  signal: AbortSignal,
  pick: (answer: Record<string, unknown>) => T | undefined,
): Promise<NoteAiResult<T>> {
  let response: Response
  try {
    response = await fetch(noteAi(id).path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    return { ok: false, problem: signal.aborted ? 'stopped' : 'offline' }
  }
  const answer: unknown = await response.json().catch(() => undefined)
  if (!response.ok) return refusal(answer)
  const value = isObject(answer) && answer.action === body.action ? pick(answer) : undefined
  return value === undefined ? { ok: false, problem: 'failed' } : { ok: true, value }
}

/** The reader's own text of a page, null when they typed none, or undefined when it is neither. */
function ownOf(value: unknown): PageText['own'] | undefined {
  if (value === null) return null
  return isObject(value) && isString(value.text) && isString(value.at) ? { text: value.text, at: value.at } : undefined
}

function pageTextOf(value: unknown): PageText | undefined {
  if (!isObject(value)) return undefined
  const { pageId, text, model, readAt, current } = value
  const own = ownOf(value.own)
  if (!isString(pageId) || !isString(text) || !isString(readAt) || typeof current !== 'boolean') return undefined
  if ((model !== null && !isString(model)) || own === undefined) return undefined
  return { pageId, text, model, readAt, current, own }
}

const textOrNone = (value: unknown): PageText | null | undefined => (value === null ? null : pageTextOf(value))

function cardsOf(value: unknown): NoteAiCard[] | undefined {
  if (!Array.isArray(value)) return undefined
  const cards: NoteAiCard[] = []
  for (const card of value) {
    if (!isObject(card) || !isString(card.front) || !isString(card.back)) return undefined
    cards.push({ front: card.front, back: card.back })
  }
  return cards
}

/** Reads one page's handwriting, or answers the text it has when the page hasn't changed since it was read. */
export function readPageText(id: string, pageId: string, signal: AbortSignal): Promise<NoteAiResult<PageText>> {
  return ask(id, { action: 'read', pageId }, signal, (answer) => pageTextOf(answer.text))
}

/** Keeps the reader's own text of a page, answering it, or null once an empty one has removed the page's text. */
export function correctPageText(
  id: string,
  correction: PageTextCorrection,
  signal: AbortSignal,
): Promise<NoteAiResult<PageText | null>> {
  return ask(id, { action: 'correct', ...correction }, signal, (answer) => textOrNone(answer.text))
}

/** Drops the reader's own text of a page for the one read since, which it answers. */
export function dropOwnText(id: string, pageId: string, signal: AbortSignal): Promise<NoteAiResult<PageText>> {
  return ask(id, { action: 'drop-own', pageId }, signal, (answer) => pageTextOf(answer.text))
}

/** A summary of the note, from its pages' text. */
export function summariseNote(
  id: string,
  signal: AbortSignal,
): Promise<NoteAiResult<Omit<Extract<NoteAiAnswer, { action: 'summary' }>, 'action'>>> {
  return ask(id, { action: 'summary' }, signal, ({ summary, model }) =>
    isString(summary) && isString(model) ? { summary, model } : undefined,
  )
}

const arePageNumbers = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((number) => isInt(number, 1, Number.MAX_SAFE_INTEGER))

/** The answer to a question about the note, from its pages' text, with the numbers of the pages it used. */
export function askNote(
  id: string,
  question: NoteQuestion,
  signal: AbortSignal,
): Promise<NoteAiResult<Omit<Extract<NoteAiAnswer, { action: 'ask' }>, 'action'>>> {
  return ask(id, { action: 'ask', ...question }, signal, ({ answer, pages, model }) =>
    isString(answer) && arePageNumbers(pages) && isString(model) ? { answer, pages, model } : undefined,
  )
}

export interface NoteCardsValue {
  cards: NoteAiCard[]
  book: { slug: string; title: string }
  position: PagePosition
  model: string
}

/** Flashcards from the note, with the book they are saved to and the note's place in it. */
export function noteCards(id: string, signal: AbortSignal): Promise<NoteAiResult<NoteCardsValue>> {
  return ask(id, { action: 'cards' }, signal, (answer) => {
    const cards = cardsOf(answer.cards)
    const position = parsePosition(answer.position)
    const { book, model } = answer
    if (!cards || !position || !isString(model) || !isObject(book)) return undefined
    return isString(book.slug) && isString(book.title)
      ? { cards, book: { slug: book.slug, title: book.title }, position, model }
      : undefined
  })
}
