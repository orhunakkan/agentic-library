import '@tanstack/react-start/server-only'
import { randomBytes } from 'node:crypto'
import { isUuid } from '../../shared/uuid.ts'
import {
  type DeliveryEvent,
  type DeliveryProblem,
  MAX_WEBHOOKS,
  type WebhookDeliveryView,
  type WebhookEvent,
  type WebhookPause,
  type WebhookView,
} from '../../shared/webhooks/contract.ts'
import { recordEvent } from '../audit.ts'
import { getConfig, type Kek } from '../config.ts'
import type { Db, Pool } from '../db.ts'
import { associatedData, open, type Sealed, seal } from '../key-crypto.ts'
import { SECRET_PREFIX } from './sign.ts'

const SECRET_BYTES = 32

/** How many of a webhook's newest deliveries the page lists. */
const LISTED_DELIVERIES = 20

/** The most events that may wait for one webhook: more than deleting every highlight an account can hold. */
export const MAX_WAITING = 20_000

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
  last_problem: DeliveryProblem | null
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
 * Queues `event` about each of `subjects` for the reader's unpaused webhooks that take it, so a reader with none pays
 * one indexed lookup. Run it in the transaction that makes the change, so an event is neither lost nor sent for a change
 * that was undone. `subjects` are ids; what is sent is read when it is sent, so a highlight changed again before its
 * first change went out needs no second one. A webhook with over `MAX_WAITING` waiting is paused.
 *
 * The webhooks are locked first, so one being removed at the same moment is left out, rather than failing the change.
 * A change still waiting is locked too, and one already locked doesn't count: it may be on its way with what it read.
 */
export async function queueEvent(
  db: Db,
  userId: number,
  event: WebhookEvent,
  subjects: readonly string[],
  book: string,
): Promise<void> {
  const ids = [...subjects]
  const queued = await db<{ webhook_id: string }[]>`
    with takers as materialized (
      select id, created_at from webhooks
      where user_id = ${userId} and paused is null and ${event}::text = any(events)
      for key share),
    waiting as materialized (
      select d.webhook_id, d.subject from takers join webhook_deliveries d on d.webhook_id = takers.id
      where d.event = 'highlight.updated' and d.event = ${event} and d.subject = any(${ids}::text[])
        and d.done is null and d.attempts = 0 and d.leased_until is null
      for update of d skip locked)
    insert into webhook_deliveries (webhook_id, event, subject, book)
    select takers.id, ${event}, subject, ${book}::text
    from takers cross join unnest(${ids}::text[]) as subject
    where not exists (select 1 from waiting where waiting.webhook_id = takers.id and waiting.subject = subject)
    order by takers.created_at, takers.id
    returning webhook_id`
  if (!queued.length) return
  const full = await db<{ id: string }[]>`
    update webhooks set paused = 'full'
    where id = any(${queued.map((row) => row.webhook_id)}::uuid[]) and ${MAX_WAITING} < (
      select count(*) from (
        select 1 from webhook_deliveries d where d.webhook_id = webhooks.id and d.done is null limit ${MAX_WAITING + 1}
      ) as counted)
    returning id`
  for (const { id } of full) await recordPause(db, userId, id, 'full')
}

const recordPause = (
  db: Db,
  userId: number,
  id: string,
  reason: WebhookPause,
  { ip = null, detail = {} }: { ip?: string | null; detail?: Record<string, unknown> } = {},
) => recordEvent(db, 'webhook.paused', { userId, ip, detail: { ...detail, id, reason } })

/** Pauses a webhook that sends, and records why. Run it in the transaction that decides to. */
export async function pauseWebhook(db: Db, userId: number, id: string, reason: WebhookPause): Promise<void> {
  const result = await db`update webhooks set paused = ${reason} where id = ${id} and paused is null`
  if (result.count > 0) await recordPause(db, userId, id, reason)
}

/**
 * Pauses every webhook of an account whose password was set without the old one, as whoever had the old one may have
 * added an address of their own. Answers how many.
 */
export async function pauseForReset(
  db: Db,
  userId: number,
  by: { ip?: string | null; detail: Record<string, unknown> },
): Promise<number> {
  const rows = await db<{ id: string }[]>`
    update webhooks set paused = 'reset' where user_id = ${userId} and paused is null returning id`
  for (const { id } of rows) await recordPause(db, userId, id, 'reset', by)
  return rows.length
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
