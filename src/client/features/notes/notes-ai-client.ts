import { type PagePosition, parsePosition } from '~/shared/content/position'
import { isObject } from '~/shared/lib/json-shape'
import { type NoteAiAnswer, type NoteAiBody, type NoteAiCard, noteAi, type PageText } from '~/shared/notes/ai-contract'

/** Refusals that carry nothing more than their code. */
const PLAIN = [
  'signed_out',
  'not_found',
  'invalid',
  'no_key',
  'empty',
  'no_book',
  'no_vision',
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
  /** Pages with ink and no current text, which a summary or cards need read first. */
  | { ok: false; problem: 'unread'; pageIds: string[] }

export type NoteAiResult<T> = { ok: true; value: T } | NoteAiFailure

const isPlain = (value: unknown): value is (typeof PLAIN)[number] => PLAIN.some((code) => code === value)

const isText = (value: unknown): value is string => typeof value === 'string'

/** Reads a refusal's body by its code; one this client doesn't know, or one missing what its code carries, is failed. */
function refusal(body: unknown): NoteAiFailure {
  if (!isObject(body)) return { ok: false, problem: 'failed' }
  if (body.error === 'rate')
    return isText(body.retryAt)
      ? { ok: false, problem: 'rate', retryAt: body.retryAt }
      : { ok: false, problem: 'failed' }
  if (body.error === 'unread')
    return Array.isArray(body.pageIds) && body.pageIds.every(isText)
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

function pageTextOf(value: unknown): PageText | undefined {
  if (!isObject(value)) return undefined
  const { pageId, text, model, readAt, current } = value
  return isText(pageId) && isText(text) && isText(model) && isText(readAt) && typeof current === 'boolean'
    ? { pageId, text, model, readAt, current }
    : undefined
}

function cardsOf(value: unknown): NoteAiCard[] | undefined {
  if (!Array.isArray(value)) return undefined
  const cards: NoteAiCard[] = []
  for (const card of value) {
    if (!isObject(card) || !isText(card.front) || !isText(card.back)) return undefined
    cards.push({ front: card.front, back: card.back })
  }
  return cards
}

/** Reads one page's handwriting, or answers the text it has when the page hasn't changed since it was read. */
export function readPageText(id: string, pageId: string, signal: AbortSignal): Promise<NoteAiResult<PageText>> {
  return ask(id, { action: 'read', pageId }, signal, (answer) => pageTextOf(answer.text))
}

/** A summary of the note, from its pages' text. */
export function summariseNote(
  id: string,
  signal: AbortSignal,
): Promise<NoteAiResult<Omit<Extract<NoteAiAnswer, { action: 'summary' }>, 'action'>>> {
  return ask(id, { action: 'summary' }, signal, ({ summary, model }) =>
    isText(summary) && isText(model) ? { summary, model } : undefined,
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
    if (!cards || !position || !isText(model) || !isObject(book)) return undefined
    return isText(book.slug) && isText(book.title)
      ? { cards, book: { slug: book.slug, title: book.title }, position, model }
      : undefined
  })
}
