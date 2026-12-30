import type { AskEvent } from '~/shared/ask/events'
import type { ThreadTurn } from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { codePointCount } from '~/shared/lib/code-point-count'
import { isObject } from '~/shared/lib/json-shape'
import { plainAnswer } from './answer-format'

export const QUESTION_MAX = 2_000
export const QUOTE_MAX = 1_000
const HISTORY_TURNS = 10
const HISTORY_CHARS = 16_000

export type AskAction = 'explain' | 'summary' | 'recap' | 'define' | 'quiz' | 'flashcards' | 'guide'

export const isStudyAction = (action: AskAction | null | undefined): action is 'quiz' | 'flashcards' =>
  action === 'quiz' || action === 'flashcards'

export type AskProblem =
  | 'signed_out'
  | 'no_key'
  | 'not_found'
  | 'no_prompt'
  | 'invalid'
  | 'too_little'
  | 'too_early'
  | 'no_text'
  | 'limit'
  | 'too_long'
  | 'key_rejected'
  | 'billing'
  | 'busy'
  | 'bad_format'
  | 'refusal'
  | 'unreachable'
  | 'failed'

export function historyFor(turns: readonly ThreadTurn[]): { role: 'user' | 'assistant'; text: string }[] {
  const plain = turns
    .map((t) => ({ role: t.role, text: plainAnswer(t.text).trim() }))
    .filter((t) => t.text)
    .slice(-HISTORY_TURNS)
  let total = plain.reduce((n, t) => n + codePointCount(t.text), 0)
  while (plain.length > 1 && total > HISTORY_CHARS) total -= codePointCount(plain.shift()?.text ?? '')
  const only = plain[0]
  if (plain.length === 1 && only && total > HISTORY_CHARS) only.text = [...only.text].slice(-HISTORY_CHARS).join('')
  return plain
}

function parseAskEvent(line: string): AskEvent | null {
  if (!line.trim()) return null
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) && typeof value.type === 'string' ? (value as AskEvent) : null
  } catch {
    return null
  }
}

function* eventsIn(lines: readonly string[]): Generator<AskEvent> {
  for (const line of lines) {
    const event = parseAskEvent(line)
    if (event) yield event
  }
}

export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AskEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = done ? '' : (lines.pop() ?? '')
      yield* eventsIn(lines)
      if (done) return
    }
  } finally {
    reader.releaseLock()
  }
}

export interface AskRequest {
  /** The reader's page; null in the player, whose place goes with the question instead. */
  position: PagePosition | null
  wholeBook: boolean
  question: string
  quote: string | null
  history: { role: 'user' | 'assistant'; text: string }[]
  highlights?: true
  action?: AskAction
  prompt?: string
  spoken?: true
  /** Asked in a spoken conversation, whose answers are kept short to listen to. Only with `spoken`. */
  conversation?: true
  tutor?: true
  /** The result of the quiz a quiz follows up, on what the reader missed in it. */
  followUp?: string
  /** A quiz of three types of question; a server asked without it answers multiple choice alone. */
  mixed?: true
}

export type AskResult =
  | { ok: true; events: AsyncGenerator<AskEvent> }
  | { ok: false; problem: AskProblem; retryAt?: string }

/** The refusals an Ask endpoint answers before it streams, each a problem the panel words. */
export const ASK_REFUSALS: readonly AskProblem[] = [
  'signed_out',
  'no_key',
  'not_found',
  'no_prompt',
  'invalid',
  'too_little',
  'too_early',
  'no_text',
  'limit',
  'too_long',
  'failed',
]

export const sendQuestion = (bookSlug: string, request: AskRequest, signal: AbortSignal): Promise<AskResult> =>
  postQuestion(`/read/${encodeURIComponent(bookSlug)}/ask`, request, signal)

/** Asks at a place in an audiobook: the question alone, as the server finds the text and the passage just heard. */
export function sendListeningQuestion(
  audiobookId: string,
  { episode, positionMs }: { episode: string; positionMs: number },
  { question, history, action, spoken, conversation, tutor }: AskRequest,
  signal: AbortSignal,
): Promise<AskResult> {
  const place = { episode, positionMs: Math.max(0, Math.floor(positionMs)) }
  return postQuestion(
    `/account/books/${encodeURIComponent(audiobookId)}/ask`,
    { ...place, question, history, action, spoken, conversation, tutor },
    signal,
  )
}

async function postQuestion(path: string, body: object, signal: AbortSignal): Promise<AskResult> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (response.ok && response.body) return { ok: true, events: readEvents(response.body) }
  const refusal = (await response.json().catch(() => ({}))) as { error?: string; retryAt?: string }
  const problem = ASK_REFUSALS.find((p) => p === refusal.error) ?? 'failed'
  return { ok: false, problem, ...(refusal.retryAt ? { retryAt: refusal.retryAt } : {}) }
}
