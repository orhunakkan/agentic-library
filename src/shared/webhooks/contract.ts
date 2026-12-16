import { type EndpointUrlOptions, type EndpointUrlProblem, readOutboundUrl } from '../ai-endpoint/url.ts'

/** The events a webhook can take, in the order the page lists them. */
export const WEBHOOK_EVENTS = ['highlight.created', 'highlight.updated', 'highlight.deleted', 'article.saved'] as const

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

/** What a delivery can be about: an event the webhook takes, or the test the reader sends from the page. */
export type DeliveryEvent = WebhookEvent | 'ping'

/** The most webhooks an account keeps. */
export const MAX_WEBHOOKS = 5

/**
 * Why a webhook is paused, and sends nothing until the reader resumes it: a delivery failed on its last try, the
 * address answered 410, which says it is gone, too many events wait for it, or the account's password was reset.
 */
export type WebhookPause = 'failing' | 'gone' | 'full' | 'reset'

/**
 * Why a try got no answer: the server's rules refused the address (`scheme`, `address`, `own_host`) or a redirect, the
 * receiver took too long or couldn't be reached, or something failed in Folio itself.
 */
export type DeliveryProblem = 'scheme' | 'address' | 'own_host' | 'redirect' | 'timeout' | 'unreachable' | 'internal'

/** One delivery as the page lists it. Times are ISO strings. */
export interface WebhookDeliveryView {
  id: string
  event: DeliveryEvent
  /** When the event happened. */
  at: string
  attempts: number
  /** `skipped` when what it was about was gone before it was sent. */
  outcome: 'waiting' | 'delivered' | 'failed' | 'skipped'
  /** The HTTP status of the last try, or null when there was no answer or no try. */
  status: number | null
  /** Why the last try got no answer, or null. */
  problem: DeliveryProblem | null
  /** When it is tried next, or null once it is done. */
  nextAttemptAt: string | null
}

export interface WebhookView {
  id: string
  url: string
  events: WebhookEvent[]
  paused: WebhookPause | null
  createdAt: string
  lastSuccessAt: string | null
  /** The newest deliveries, newest first. */
  deliveries: WebhookDeliveryView[]
}

export type WebhookUrlResult = { ok: true; url: string } | { ok: false; problem: EndpointUrlProblem }

/**
 * A webhook's address, trimmed and otherwise as typed, or why this server may not call it. It may have a query, as some
 * receivers carry a token in it.
 */
export function readWebhookUrl(text: string, { allowPrivate }: EndpointUrlOptions): WebhookUrlResult {
  const read = readOutboundUrl(text, { allowPrivate, query: true })
  return read.ok ? { ok: true, url: text.trim() } : read
}

/** The events a form chose, each once and in the page's order; null for none, or one a webhook can't take. */
export function readWebhookEvents(values: readonly unknown[]): WebhookEvent[] | null {
  const known: readonly unknown[] = WEBHOOK_EVENTS
  if (!values.length || !values.every((value) => known.includes(value))) return null
  return WEBHOOK_EVENTS.filter((event) => values.includes(event))
}
