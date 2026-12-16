import '@tanstack/react-start/server-only'
import { randomBytes } from 'node:crypto'
import { isUuid } from '../../shared/uuid.ts'
import {
  type DeliveryEvent,
  MAX_WEBHOOKS,
  type WebhookDeliveryView,
  type WebhookEvent,
  type WebhookPause,
  type WebhookView,
} from '../../shared/webhooks/contract.ts'
import { getConfig, type Kek } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { associatedData, open, type Sealed, seal } from '../key-crypto.ts'
import { SECRET_PREFIX } from './sign.ts'

const SECRET_BYTES = 32

/** How many of a webhook's newest deliveries the page lists. */
const LISTED_DELIVERIES = 20

/** How long a finished delivery is kept, to list it and to send a failed one again. */
const KEPT_DAYS = 7

export interface SealedSecret {
  user_id: string
  ciphertext: Buffer
  iv: Buffer
  auth_tag: Buffer
  kek_id: number
}

const secretAad = (userId: number | string) => associatedData(userId, 'webhook')

function newSecret(userId: number): { secret: string; sealed: Sealed } {
  const { kek } = getConfig()
  if (!kek) throw new Error('No KEK is configured, so a webhook has no secret to sign with')
  const secret = `${SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString('base64')}`
  return { secret, sealed: seal(secret, kek, secretAad(userId)) }
}

/** The secret a row holds. Throws when its KEK is neither of `keks`. */
export function openSecret(row: SealedSecret, keks: readonly (Kek | null)[]): string {
  const kek = keks.find((known) => known?.id === row.kek_id)
  if (!kek) throw new Error(`A webhook secret of user ${row.user_id} is under an unknown KEK (id ${row.kek_id})`)
  return open({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag }, kek, secretAad(row.user_id))
}

/**
 * Adds a webhook, or answers `'limit'` when the reader has `MAX_WEBHOOKS`, counted under the reader's lock. The secret
 * is answered here and never again.
 */
export function addWebhook(
  pool: Pool,
  userId: number,
  { url, events }: { url: string; events: readonly WebhookEvent[] },
): Promise<{ id: string; secret: string } | 'limit'> {
  const { secret, sealed } = newSecret(userId)
  return pool.begin(async (tx): Promise<{ id: string; secret: string } | 'limit'> => {
    await tx`select id from users where id = ${userId} for update`
    const [count] = await tx<{ count: number }[]>`
      select count(*)::int as count from webhooks where user_id = ${userId}`
    if ((count?.count ?? 0) >= MAX_WEBHOOKS) return 'limit'
    /** An insert with returning yields exactly its one row. */
    const [{ id }] = await tx<[{ id: string }]>`
      insert into webhooks (user_id, url, events, ciphertext, iv, auth_tag, kek_id)
      values (${userId}, ${url}, ${[...events]}::text[], ${sealed.ciphertext}, ${sealed.iv}, ${sealed.authTag},
        ${sealed.kekId})
      returning id`
    return { id, secret }
  })
}

interface DeliveryRow {
  id: string
  webhook_id: string
  event: DeliveryEvent
  occurred_at: Date
  attempts: number
  next_attempt_at: Date
  done: 'delivered' | 'failed' | 'skipped' | null
  last_status: number | null
  last_problem: string | null
}

const toDelivery = (row: DeliveryRow): WebhookDeliveryView => ({
  id: row.id,
  event: row.event,
  at: row.occurred_at.toISOString(),
  attempts: row.attempts,
  outcome: row.done ?? 'waiting',
  status: row.last_status,
  problem: row.last_problem,
  nextAttemptAt: row.done ? null : row.next_attempt_at.toISOString(),
})

/** The reader's webhooks, oldest first, each with its newest deliveries. */
export async function listWebhooks(db: Db, userId: number): Promise<WebhookView[]> {
  const webhooks = await db<
    {
      id: string
      url: string
      events: WebhookEvent[]
      paused: WebhookPause | null
      created_at: Date
      last_success_at: Date | null
    }[]
  >`
    select id, url, events, paused, created_at, last_success_at from webhooks
    where user_id = ${userId} order by created_at, id`
  if (!webhooks.length) return []
  const deliveries = await db<DeliveryRow[]>`
    select d.* from webhooks w cross join lateral (
      select id, webhook_id, event, occurred_at, attempts, next_attempt_at, done, last_status, last_problem
      from webhook_deliveries where webhook_id = w.id order by id desc limit ${LISTED_DELIVERIES}) d
    where w.user_id = ${userId} order by d.id desc`
  return webhooks.map((webhook) => ({
    id: webhook.id,
    url: webhook.url,
    events: webhook.events,
    paused: webhook.paused,
    createdAt: webhook.created_at.toISOString(),
    lastSuccessAt: webhook.last_success_at?.toISOString() ?? null,
    deliveries: deliveries.filter((delivery) => delivery.webhook_id === webhook.id).map(toDelivery),
  }))
}

/** Removes a webhook and everything queued for it, and answers its address; null when the reader has no such one. */
export async function removeWebhook(db: Db, userId: number, id: string): Promise<string | null> {
  if (!isUuid(id)) return null
  const [row] = await db<{ url: string }[]>`
    delete from webhooks where id = ${id} and user_id = ${userId} returning url`
  return row?.url ?? null
}

/** Changes the events a webhook takes from now on; what is queued already is still sent. */
export async function setEvents(db: Db, userId: number, id: string, events: readonly WebhookEvent[]): Promise<boolean> {
  if (!isUuid(id)) return false
  const result = await db`
    update webhooks set events = ${[...events]}::text[] where id = ${id} and user_id = ${userId}`
  return result.count > 0
}

/** Replaces a webhook's secret at once and answers the new one, shown once; null when the reader has no such webhook. */
export async function renewSecret(db: Db, userId: number, id: string): Promise<string | null> {
  if (!isUuid(id)) return null
  const { secret, sealed } = newSecret(userId)
  const result = await db`
    update webhooks set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, auth_tag = ${sealed.authTag},
      kek_id = ${sealed.kekId}
    where id = ${id} and user_id = ${userId}`
  return result.count > 0 ? secret : null
}

/**
 * Resumes a paused webhook: what was waiting, and what failed in the last seven days, is sent now with all its tries.
 * A failed test isn't sent again. Answers false when the reader has no such webhook, or it isn't paused.
 */
export async function resume(pool: Pool, userId: number, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  return pool.begin(async (tx): Promise<boolean> => {
    const result = await tx`
      update webhooks set paused = null where id = ${id} and user_id = ${userId} and paused is not null`
    if (result.count === 0) return false
    await tx`
      update webhook_deliveries set attempts = 0, next_attempt_at = now(), done = null, done_at = null
      where webhook_id = ${id} and event <> 'ping'
        and (done is null or (done = 'failed' and done_at > now() - make_interval(days => ${KEPT_DAYS})))`
    return true
  })
}

/**
 * Queues `event` about each of `subjects` for the reader's unpaused webhooks that take it, in one statement, so a
 * reader with none pays one indexed lookup. Run it in the transaction that makes the change, so an event is neither
 * lost nor sent for a change that was undone. `subjects` are ids; what is sent is read when it is sent.
 */
export async function queueEvent(
  db: Db,
  userId: number,
  event: WebhookEvent,
  subjects: readonly string[],
  book: string,
): Promise<void> {
  await db`
    insert into webhook_deliveries (webhook_id, event, subject, book)
    select webhooks.id, ${event}::text, subject, ${book}::text
    from webhooks cross join unnest(${[...subjects]}::text[]) as subject
    where user_id = ${userId} and paused is null and ${event}::text = any(events)
    order by webhooks.created_at, webhooks.id`
}

/** Deletes deliveries done over seven days ago; one that still waits is kept. */
export async function sweepDeliveries(db: Db): Promise<void> {
  await db`delete from webhook_deliveries where done_at < now() - make_interval(days => ${KEPT_DAYS})`
}

/** Re-seals every secret under `previous` with `current`, as `rotateKeys` does for API keys. */
export async function rotateWebhookSecrets(db: Db, current: Kek, previous: Kek | null) {
  const rows = await db<(SealedSecret & { id: string })[]>`
    select id, user_id, ciphertext, iv, auth_tag, kek_id from webhooks where kek_id <> ${current.id}`
  let rotated = 0
  let unreadable = 0
  for (const row of rows) {
    if (!previous || row.kek_id !== previous.id) {
      unreadable++
      continue
    }
    const sealed = seal(openSecret(row, [previous]), current, secretAad(row.user_id))
    await db`
      update webhooks set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, auth_tag = ${sealed.authTag},
        kek_id = ${sealed.kekId}
      where id = ${row.id} and kek_id = ${row.kek_id}`
    rotated++
  }
  return { rotated, unreadable }
}
