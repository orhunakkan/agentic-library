import '@tanstack/react-start/server-only'
import { isUuid } from '../../shared/uuid.ts'
import type { DeliveryEvent, WebhookPause } from '../../shared/webhooks/contract.ts'
import { BlockedAddress, guardedFetch } from '../ai-endpoint/guarded-fetch.ts'
import { listedBook } from '../api/v1/books.ts'
import { highlightData } from '../api/v1/highlights.ts'
import { recordEvent } from '../audit.ts'
import { getConfig } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { readCapped } from '../json-body.ts'
import { folioUserAgent } from '../outbound.ts'
import { retryAfterSeconds } from '../readwise/client.ts'
import { logError } from '../redact.ts'
import { signature } from './sign.ts'
import { openSecret, type SealedSecret } from './store.ts'

/** How many deliveries one run takes, and how many it sends at once. */
export const BATCH_SIZE = 50
const AT_ONCE = 4

/** How long a receiver has to answer, the name's lookup included. */
const TIMEOUT_MS = 10_000

/** How long a run holds a delivery: longer than a whole batch takes when every receiver times out. */
const LEASE_SECONDS = 5 * 60

/** How much of an answer is read, so a receiver that is still writing one isn't cut off; nothing of it is kept. */
const MAX_ANSWER_BYTES = 64 * 1024

const MINUTE = 60
const HOUR = 60 * MINUTE
/** How long after each failed try the next one comes: eight tries over about two days. */
const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR]

const GONE = 410
/** The answers whose `Retry-After` is honoured: too many requests, and down for now. */
const BUSY = new Set([429, 503])

export interface DeliverOptions {
  /** The time to send as of; the database's clock when absent. Tests move it on. */
  now?: Date
  timeoutMs?: number
}

interface Delivery {
  id: string
  webhook_id: string
  message_id: string
  event: DeliveryEvent
  subject: string
  book: string | null
  occurred_at: Date
}

interface Target extends SealedSecret {
  url: string
  paused: WebhookPause | null
}

/** What one try came to: the receiver's status, or why there was no answer. */
type Answer = { status: number; retryAfter: string | null } | { status: null; problem: string }

const clockOf = (db: Db, { now }: DeliverOptions) => db`coalesce(${now ?? null}::timestamptz, now())`

/**
 * Takes up to `BATCH_SIZE` due deliveries for `LEASE_SECONDS`, so no other run sends them meanwhile. Readers take turns:
 * every reader's oldest comes before any reader's second, so one with a long queue doesn't hold up the others. A paused
 * webhook's, and a disabled account's, wait.
 */
function lease(db: Db, options: DeliverOptions): Promise<Delivery[]> {
  const clock = clockOf(db, options)
  const free = db`(d.leased_until is null or d.leased_until <= ${clock})`
  return db<Delivery[]>`
    with due as (
      select d.id, row_number() over (partition by w.user_id order by d.next_attempt_at, d.id) as turn
      from webhook_deliveries d
      join webhooks w on w.id = d.webhook_id and w.paused is null
      join users u on u.id = w.user_id and u.disabled_at is null
      where d.done is null and d.next_attempt_at <= ${clock} and ${free}),
    taken as (
      select d.id, due.turn from webhook_deliveries d join due on due.id = d.id
      where d.done is null and ${free}
      order by due.turn, d.next_attempt_at, d.id limit ${BATCH_SIZE}
      for update of d skip locked),
    leased as (
      update webhook_deliveries d set leased_until = ${clock} + make_interval(secs => ${LEASE_SECONDS})
      from taken where d.id = taken.id
      returning d.id, d.webhook_id, d.message_id, d.event, d.subject, d.book, d.occurred_at, taken.turn)
    select id, webhook_id, message_id, event, subject, book, occurred_at from leased order by turn, id`
}

/**
 * Sends the deliveries that are due, at most `BATCH_SIZE` of them and `AT_ONCE` at a time, and records each. Answers
 * how many it took, so a caller can tell when there may be more. Without a KEK no secret opens, so nothing is sent.
 */
export async function deliverDue(db: Pool, options: DeliverOptions = {}): Promise<number> {
  if (!getConfig().kek) return 0
  const deliveries = await lease(db, options)
  const waiting = deliveries.values()
  /** One failing to be recorded leaves the rest to be sent; its lease runs out, and it is sent again. */
  const work = async () => {
    for (const delivery of waiting)
      await deliver(db, delivery, options).catch((error: unknown) => logError('webhook delivery', error))
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return deliveries.length
}

/**
 * Sends a test `ping` to one of the reader's webhooks now, paused or not, and answers how it went, or null when they
 * have no such webhook. It is tried once, and never pauses the webhook.
 */
export async function sendTest(
  db: Pool,
  userId: number,
  webhookId: string,
  options: DeliverOptions = {},
): Promise<'delivered' | 'failed' | null> {
  if (!isUuid(webhookId)) return null
  const [delivery] = await db<Delivery[]>`
    insert into webhook_deliveries (webhook_id, event, subject, leased_until)
    select id, 'ping', id::text, now() + make_interval(secs => ${LEASE_SECONDS})
    from webhooks where id = ${webhookId} and user_id = ${userId}
    returning id, webhook_id, message_id, event, subject, book, occurred_at`
  if (!delivery) return null
  return (await deliver(db, delivery, options)) ? 'delivered' : 'failed'
}

/** Sends one delivery and records what came of it; true when the receiver took it. */
async function deliver(db: Pool, delivery: Delivery, options: DeliverOptions): Promise<boolean> {
  /** Read now, as the reader may have removed, paused or re-keyed the webhook since the batch was leased. */
  const [target] = await db<Target[]>`
    select url, user_id, paused, ciphertext, iv, auth_tag, kek_id from webhooks where id = ${delivery.webhook_id}`
  if (!target) return false
  if (target.paused && delivery.event !== 'ping') {
    await db`update webhook_deliveries set leased_until = null where id = ${delivery.id} and done is null`
    return false
  }
  let answer: Answer
  try {
    const { kek, kekPrevious } = getConfig()
    const secret = openSecret(target, [kek, kekPrevious])
    const data = await dataOf(db, Number(target.user_id), delivery)
    if (!data) {
      await finish(db, delivery, 'skipped', options)
      return false
    }
    const body = JSON.stringify({ type: delivery.event, timestamp: delivery.occurred_at.toISOString(), data })
    answer = await send(target.url, secret, delivery.message_id, body, options)
  } catch (error) {
    logError('webhook delivery', error)
    answer = { status: null, problem: 'internal' }
  }
  return record(db, Number(target.user_id), delivery, answer, options)
}

/** What a delivery carries, as it is now, in the public API's shapes; null when it is gone. */
async function dataOf(db: Db, userId: number, { event, subject, book }: Delivery): Promise<object | null> {
  if (event === 'ping') return {}
  if (event === 'highlight.deleted') return { id: subject, book }
  return event === 'article.saved' ? listedBook(db, userId, book ?? '') : highlightData(db, userId, subject)
}

/** The guarded fetch webhooks are sent with, by this server's settings. The answer's length is capped as it is read. */
function webhookFetch(): typeof fetch {
  const { webhookPrivate, appOrigin } = getConfig()
  return guardedFetch({
    allowPrivate: webhookPrivate,
    ownHosts: [new URL(appOrigin).host],
    what: 'a webhook',
    maxBytes: Number.POSITIVE_INFINITY,
  })
}

async function send(
  url: string,
  secret: string,
  messageId: string,
  body: string,
  { now, timeoutMs = TIMEOUT_MS }: DeliverOptions,
): Promise<Answer> {
  const timestamp = Math.floor((now?.getTime() ?? Date.now()) / 1000)
  let response: Response
  try {
    response = await webhookFetch()(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': folioUserAgent(),
        'webhook-id': messageId,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signature(secret, messageId, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    return { status: null, problem: problemOf(error) }
  }
  /** The status alone decides, so an answer that is too long, too slow or cut off changes nothing. */
  await readCapped(response, MAX_ANSWER_BYTES).catch(() => {})
  await response.body?.cancel().catch(() => {})
  return { status: response.status, retryAfter: response.headers.get('retry-after') }
}

/** Why a try got no answer: what the guard refused, `timeout`, or `unreachable`. */
function problemOf(error: unknown): string {
  if (error instanceof BlockedAddress) return error.reason
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable'
}

/**
 * Records a try: delivered on a 2xx, tried again later on anything else, or given up after the last try. Giving up, and
 * a 410, pause the webhook; a test does neither, and isn't tried again.
 */
function record(
  db: Pool,
  userId: number,
  delivery: Delivery,
  answer: Answer,
  options: DeliverOptions,
): Promise<boolean> {
  const delivered = answer.status !== null && answer.status >= 200 && answer.status < 300
  return db.begin(async (tx): Promise<boolean> => {
    const clock = clockOf(tx, options)
    const [tried] = await tx<{ attempts: number }[]>`
      update webhook_deliveries set attempts = attempts + 1, leased_until = null, last_status = ${answer.status},
        last_problem = ${answer.status === null ? answer.problem : null}
      where id = ${delivery.id} and done is null returning attempts`
    if (!tried) return delivered
    if (delivered) {
      await finish(tx, delivery, 'delivered', options)
      await tx`update webhooks set last_success_at = ${clock} where id = ${delivery.webhook_id}`
      return true
    }
    const wait = RETRY_AFTER[tried.attempts - 1]
    const gone = answer.status === GONE
    if (delivery.event !== 'ping' && !gone && wait !== undefined) {
      const asked = answer.status !== null && BUSY.has(answer.status)
      const seconds = asked
        ? Math.max(wait, retryAfterSeconds(answer.retryAfter, options.now?.getTime() ?? Date.now()))
        : wait
      await tx`
        update webhook_deliveries set next_attempt_at = ${clock} + make_interval(secs => ${seconds})
        where id = ${delivery.id}`
      return false
    }
    await finish(tx, delivery, 'failed', options)
    if (delivery.event !== 'ping') await pause(tx, userId, delivery.webhook_id, gone ? 'gone' : 'failing')
    return false
  })
}

const finish = (db: Db, { id }: Delivery, done: 'delivered' | 'failed' | 'skipped', options: DeliverOptions) =>
  db`
    update webhook_deliveries set done = ${done}, done_at = ${clockOf(db, options)}, leased_until = null
    where id = ${id}`

async function pause(db: Db, userId: number, webhookId: string, reason: WebhookPause): Promise<void> {
  const result = await db`update webhooks set paused = ${reason} where id = ${webhookId} and paused is null`
  if (result.count > 0) await recordEvent(db, 'webhook.paused', { userId, detail: { id: webhookId, reason } })
}
