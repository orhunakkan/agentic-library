import '@tanstack/react-start/server-only'
import { isUuid } from '../../shared/uuid.ts'
import type { DeliveryEvent, DeliveryProblem, WebhookPause } from '../../shared/webhooks/contract.ts'
import { BlockedAddress, guardedFetch } from '../ai-endpoint/guarded-fetch.ts'
import { listedBook } from '../api/v1/books.ts'
import { highlightData } from '../api/v1/highlights.ts'
import type { OpenedPages } from '../books/opened.ts'
import { getConfig } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { readCapped } from '../json-body.ts'
import { folioUserAgent } from '../outbound.ts'
import { publicResolve } from '../outbound-address.ts'
import { retryAfterSeconds } from '../readwise/client.ts'
import { logError } from '../redact.ts'
import { signature } from './sign.ts'
import { openSecret, pauseWebhook, type SealedSecret } from './store.ts'

/** How many deliveries one run takes, and how many webhooks it sends to at once. */
export const BATCH_SIZE = 50
const AT_ONCE = 4

/** How long a run starts new deliveries for; with the last one's timeout, it ends within half a minute. */
const BUDGET_MS = 20_000

/** How long a receiver has to answer, the name's lookup included. */
const TIMEOUT_MS = 10_000

/** How long a run holds a delivery: far longer than a run lasts, so only one that died lets it go. */
const LEASE_SECONDS = 5 * 60

/** How much of an answer is read, so a receiver that is still writing one isn't cut off; nothing of it is kept. */
const MAX_ANSWER_BYTES = 64 * 1024

const MINUTE = 60
const HOUR = 60 * MINUTE
/** How long after each failed try the next one comes: eight tries over about two days. */
const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR]

/** How long the tries of one delivery last, at least. */
const ALL_TRIES = RETRY_AFTER.reduce((sum, wait) => sum + wait, 0)

/** How long the rest of a webhook's due deliveries wait once its address didn't answer one. */
const PUT_OFF = MINUTE

const GONE = 410
/** The answers whose `Retry-After` is honoured: too many requests, and down for now. */
const BUSY = new Set([429, 503])

export interface DeliverOptions {
  /** The time to send as of; the database's clock when absent. Tests move it on. */
  now?: Date
  timeoutMs?: number
  budgetMs?: number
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

/** The books a webhook's highlights are in, kept for the run so each is read once. */
type OpenedBooks = Map<string, OpenedPages>

/** What one try came to: the receiver's status, or why there was no answer. */
type Answer = { status: number; retryAfter: string | null } | { status: null; problem: DeliveryProblem }

const clockOf = (db: Db, { now }: DeliverOptions) => db`coalesce(${now ?? null}::timestamptz, now())`

/**
 * Takes up to `BATCH_SIZE` due deliveries for `LEASE_SECONDS`, so no other run sends them meanwhile. Readers take turns:
 * every reader's oldest comes before any reader's second, so one with a long queue doesn't hold up the others. No more
 * than a batch is read of each webhook's queue, however long it is. A paused webhook's, and a disabled account's, wait.
 */
function lease(db: Db, options: DeliverOptions): Promise<Delivery[]> {
  const clock = clockOf(db, options)
  const due = db`d.done is null and d.next_attempt_at <= ${clock}
    and (d.leased_until is null or d.leased_until <= ${clock})`
  return db<Delivery[]>`
    with due as (
      select next.id, row_number() over (partition by w.user_id order by next.next_attempt_at, next.id) as turn
      from webhooks w
      join users u on u.id = w.user_id and u.disabled_at is null
      cross join lateral (
        select d.id, d.next_attempt_at from webhook_deliveries d where d.webhook_id = w.id and ${due}
        order by d.next_attempt_at, d.id limit ${BATCH_SIZE}) as next
      where w.paused is null),
    taken as (
      select d.id, due.turn from webhook_deliveries d join due on due.id = d.id
      where ${due}
      order by due.turn, d.next_attempt_at, d.id limit ${BATCH_SIZE}
      for update of d skip locked),
    leased as (
      update webhook_deliveries d set leased_until = ${clock} + make_interval(secs => ${LEASE_SECONDS})
      from taken where d.id = taken.id
      returning d.id, d.webhook_id, d.message_id, d.event, d.subject, d.book, d.occurred_at, taken.turn)
    select id, webhook_id, message_id, event, subject, book, occurred_at from leased order by turn, id`
}

/**
 * Sends the deliveries that are due, at most `BATCH_SIZE` of them, to `AT_ONCE` webhooks at a time and one after another
 * to each, and records each. Answers how many it took, so a caller can tell when there may be more. Without a KEK no
 * secret opens, so nothing is sent.
 */
export async function deliverDue(db: Pool, options: DeliverOptions = {}): Promise<number> {
  if (!getConfig().kek) return 0
  const endsAt = Date.now() + (options.budgetMs ?? BUDGET_MS)
  const deliveries = await lease(db, options)
  const queues = Map.groupBy(deliveries, (delivery) => delivery.webhook_id).values()
  const work = async () => {
    for (const queue of queues)
      await deliverQueue(db, queue, endsAt, options).catch((error: unknown) => logError('webhook delivery', error))
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return deliveries.length
}

/**
 * Sends one webhook's leased deliveries in turn, and gives back what it doesn't get to: at once when the run's time is
 * up or the webhook is paused, and to be tried a little later when its address doesn't answer, so a dead one costs each
 * run a single wait.
 */
async function deliverQueue(
  db: Pool,
  queue: readonly Delivery[],
  endsAt: number,
  options: DeliverOptions,
): Promise<void> {
  const books: OpenedBooks = new Map()
  for (const [i, delivery] of queue.entries()) {
    const sent = Date.now() < endsAt ? await deliver(db, delivery, books, options) : 'held'
    if (sent !== 'held' && sent !== 'unanswered') continue
    const rest = queue.slice(sent === 'held' ? i : i + 1).map(({ id }) => id)
    const later = sent === 'held' ? 0 : PUT_OFF
    await db`
      update webhook_deliveries
      set leased_until = null,
        next_attempt_at = greatest(next_attempt_at, ${clockOf(db, options)} + make_interval(secs => ${later}))
      where id = any(${rest}::bigint[]) and done is null`
    return
  }
}

/**
 * Sends a test `ping` to one of the reader's webhooks now, paused or not, and answers how it went, or null when they
 * have no such webhook. It is tried once, and never pauses the webhook. Were the process to stop meanwhile, a run
 * sends it once the lease is over.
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
    from webhooks where id = ${webhookId} and user_id = ${userId} for key share
    returning id, webhook_id, message_id, event, subject, book, occurred_at`
  if (!delivery) return null
  return (await deliver(db, delivery, new Map(), options)) === 'delivered' ? 'delivered' : 'failed'
}

/**
 * Sends one delivery and records what came of it. `held` sent nothing, as the webhook is paused or gone, and leaves the
 * lease to the caller; `unanswered` means nothing answered at the address.
 */
async function deliver(
  db: Pool,
  delivery: Delivery,
  books: OpenedBooks,
  options: DeliverOptions,
): Promise<'delivered' | 'skipped' | 'failed' | 'unanswered' | 'held'> {
  /** Read now, as the reader may have removed, paused or re-keyed the webhook since the batch was leased. */
  const [target] = await db<Target[]>`
    select url, user_id, paused, ciphertext, iv, auth_tag, kek_id from webhooks where id = ${delivery.webhook_id}`
  if (!target || (target.paused && delivery.event !== 'ping')) return 'held'
  let answer: Answer
  try {
    const { kek, kekPrevious } = getConfig()
    const secret = openSecret(target, [kek, kekPrevious])
    const data = await dataOf(db, Number(target.user_id), delivery, books)
    if (!data) {
      await finish(db, delivery, 'skipped', options)
      return 'skipped'
    }
    const body = JSON.stringify({ type: delivery.event, timestamp: delivery.occurred_at.toISOString(), data })
    answer = await send(target.url, secret, delivery.message_id, body, options)
  } catch (error) {
    logError('webhook delivery', error)
    answer = { status: null, problem: 'internal' }
  }
  if (await record(db, Number(target.user_id), delivery, answer, options)) return 'delivered'
  return answer.status === null ? 'unanswered' : 'failed'
}

/** What a delivery carries, as it is now, in the public API's shapes; null when it is gone. */
async function dataOf(
  db: Db,
  userId: number,
  { event, subject, book }: Delivery,
  books: OpenedBooks,
): Promise<object | null> {
  if (event === 'ping') return {}
  if (event === 'highlight.deleted') return { id: subject, book }
  return event === 'article.saved' ? listedBook(db, userId, book ?? '') : highlightData(db, userId, subject, books)
}

/**
 * The guarded fetch webhooks are sent with, by this server's settings. The answer's length is capped as it is read. On
 * a server that allows private addresses, names come from the system, which knows the network's own.
 */
function webhookFetch(): typeof fetch {
  const { webhookPrivate, appOrigin } = getConfig()
  return guardedFetch({
    allowPrivate: webhookPrivate,
    ownHosts: [new URL(appOrigin).host],
    what: 'a webhook',
    maxBytes: Number.POSITIVE_INFINITY,
    ...(webhookPrivate ? {} : { resolve: publicResolve }),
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
function problemOf(error: unknown): DeliveryProblem {
  if (error instanceof BlockedAddress) return error.reason
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable'
}

/**
 * Records a try: delivered on a 2xx, tried again later on anything else, or given up after the last try. Giving up, and
 * a 410, pause the webhook; a test does neither, and isn't tried again. An address that took something else while this
 * one was being tried isn't dead, so it isn't paused: it may only refuse this one, as too long.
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
    /** Locked before the delivery, the order removing and resuming a webhook take them in, so they can't deadlock. */
    const [webhook] = await tx<{ alive: boolean }[]>`
      select coalesce(last_success_at > ${clock} - make_interval(secs => ${ALL_TRIES}), false) as alive
      from webhooks where id = ${delivery.webhook_id} for no key update`
    if (!webhook) return delivered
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
    if (delivery.event !== 'ping' && (gone || !webhook.alive))
      await pauseWebhook(tx, userId, delivery.webhook_id, gone ? 'gone' : 'failing')
    return false
  })
}

const finish = (db: Db, { id }: Delivery, done: 'delivered' | 'failed' | 'skipped', options: DeliverOptions) =>
  db`
    update webhook_deliveries set done = ${done}, done_at = ${clockOf(db, options)}, leased_until = null
    where id = ${id}`
