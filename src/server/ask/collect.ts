import '@tanstack/react-start/server-only'
import { cleanModelText } from '~/shared/ask/events'
import { fromStored } from '~/shared/content/position'
import type { AiProvider } from '~/shared/lib/ai-models'
import { absolute } from '../api/v1/gate.ts'
import { refFor } from '../books/ref.ts'
import type { Pool } from '../db.ts'
import { readingFor } from '../sync/store.ts'
import { type AskPrepRefusal, answer, openAskBook, prepareAsk } from './ask.ts'
import { pageIndexAt } from './context.ts'
import { parseAskInput } from './input.ts'
import type { AskErrorCode, AskEvent } from './stream.ts'

/** A page an answer cites, with a link an agent can open. */
export interface AgentCitation {
  label: string
  url: string
  citedText: string
}

/** Why an answer stream ended without an answer: the provider's error, the model declining, or a cut stream. */
export type CollectedRefusal = Exclude<AskErrorCode, 'bad_format'> | 'refusal'

export type CollectedAnswer =
  | { ok: true; text: string; citations: AgentCitation[] }
  | { ok: false; refusal: CollectedRefusal }

/**
 * Gathers an answer's events into one: the text events joined, without the marker characters the Ask panel places
 * citations with, and each cited passage once.
 */
export function answerCollector(): { send: (event: AskEvent) => void; result: () => CollectedAnswer } {
  let text = ''
  const citations = new Map<string, AgentCitation>()
  let end: { stop: string } | { error: CollectedRefusal } | null = null
  return {
    send(event) {
      switch (event.type) {
        case 'text':
          text += event.text
          return
        case 'citation': {
          const citation = { label: event.label, url: absolute(event.pageHref), citedText: event.citedText }
          citations.set(JSON.stringify(citation), citation)
          return
        }
        case 'done':
          end = { stop: event.stop }
          return
        case 'error':
          end = { error: event.code === 'bad_format' ? 'failed' : event.code }
          return
      }
    },
    result() {
      if (end === null) return { ok: false, refusal: 'failed' }
      if ('error' in end) return { ok: false, refusal: end.error }
      if (end.stop === 'refusal') return { ok: false, refusal: 'refusal' }
      return { ok: true, text: cleanModelText(text).trim(), citations: [...citations.values()] }
    },
  }
}

export interface AgentQuestion {
  slug: string
  question: string
  /** Aborts the call to the provider when the agent goes away. */
  signal: AbortSignal
  ip: string | null
  /** The access token that asked, recorded in the audit. */
  tokenId: string | null
  /** The connected app that asked, when it wasn't a token of the reader's own making. */
  appId: string | null
  fetch?: typeof fetch
}

export type AgentRefusal = 'not_found' | 'no_place' | AskPrepRefusal['refusal'] | CollectedRefusal

export type AgentAnswer =
  | { ok: true; text: string; citations: AgentCitation[] }
  | {
      ok: false
      refusal: AgentRefusal
      /** The provider the reader's model needs, once it is known, so a refusal can name it. */
      provider: AiProvider | null
      retryAt?: Date
    }

/**
 * Asks a question about a book for an AI agent, on the reader's own key and model, as a plain question: the book up
 * to the reader's saved place and never past it, with no quote, history, highlights, saved prompt or study action.
 * With no saved place in the book, it refuses rather than guessing one. The answer comes back whole.
 */
export async function askForAgent(db: Pool, userId: number, ask: AgentQuestion): Promise<AgentAnswer> {
  const book = await openAskBook(db, userId, ask.slug)
  if (!book) return { ok: false, refusal: 'not_found', provider: null }
  const place = await readingFor(db, userId, refFor(ask.slug))
  if (!place) return { ok: false, refusal: 'no_place', provider: null }
  const input = parseAskInput({
    position: fromStored(place.chapter, place.page),
    wholeBook: false,
    question: ask.question,
    quote: null,
    history: [],
  })
  if (!input) return { ok: false, refusal: 'invalid', provider: null }
  const pageIndex = pageIndexAt(book.text, input.position)
  if (pageIndex === null) return { ok: false, refusal: 'no_place', provider: null }

  const prepared = await prepareAsk(db, userId, {
    book,
    input,
    pageIndex,
    ip: ask.ip,
    detail: { via: 'mcp', tokenId: ask.tokenId, appId: ask.appId },
  })
  if (prepared.refusal !== null) return { ok: false, ...prepared }

  const collect = answerCollector()
  await answer({ ...prepared.job, signal: ask.signal, send: collect.send, fetch: ask.fetch })
  const collected = collect.result()
  return collected.ok ? collected : { ...collected, provider: prepared.job.request.provider }
}
