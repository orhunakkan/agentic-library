import '@tanstack/react-start/server-only'
import type { AuditEvent } from './audit.ts'
import type { Db, Pool } from './db.ts'
import {
  API_KEY_LIMIT,
  ARTICLE_SAVE_LIMIT,
  ARTICLE_SUMMARY_LIMIT,
  ASK_LIMIT,
  BOOK_DOWNLOAD_LIMIT,
  charactersRetryAt,
  EXPORT_LIMIT,
  FEED_FOLLOW_LIMIT,
  IMPORT_LIMIT,
  type Limit,
  LOOKUP_LIMIT,
  MAIL_IN_LIMIT,
  NOTE_AI_LIMIT,
  nextAllowedAt,
  ORGANISE_LIMIT,
  REPO_ADD_LIMIT,
  REPO_REFRESH_LIMIT,
  SPEECH_LIMIT,
  TRANSCRIPT_LIMIT,
  TRANSLATE_LIMIT,
  WORD_LOOKUP_LIMIT,
  XRAY_LIMIT,
} from './rate-limit.ts'
import { type CountedAs, recordUsage, usageSince } from './speech/store.ts'

interface EventQuota {
  limit: Limit
  /** The audit events that spend this quota; a reservation is written as the first unless told otherwise. */
  events: readonly [AuditEvent, ...AuditEvent[]]
}

/** Quotas whose units are audit events, one event per unit. */
const EVENT_QUOTAS = {
  ask: { limit: ASK_LIMIT, events: ['book.asked'] },
  xray: { limit: XRAY_LIMIT, events: ['book.xray_built'] },
  'note-ai': { limit: NOTE_AI_LIMIT, events: ['note.ai_used'] },
  'article-summary': { limit: ARTICLE_SUMMARY_LIMIT, events: ['article.summarised'] },
  organise: { limit: ORGANISE_LIMIT, events: ['library.organised'] },
  'word-lookup': { limit: WORD_LOOKUP_LIMIT, events: ['word.looked_up'] },
  translate: { limit: TRANSLATE_LIMIT, events: ['word.translated'] },
  'book-lookup': { limit: LOOKUP_LIMIT, events: ['book.looked_up'] },
  'repo-add': { limit: REPO_ADD_LIMIT, events: ['repo.added'] },
  'repo-refresh': { limit: REPO_REFRESH_LIMIT, events: ['repo.refreshed'] },
  export: { limit: EXPORT_LIMIT, events: ['account.exported'] },
  'book-download': { limit: BOOK_DOWNLOAD_LIMIT, events: ['book.downloaded'] },
  'mail-in': { limit: MAIL_IN_LIMIT, events: ['mail.received'] },
  'feed-follow': { limit: FEED_FOLLOW_LIMIT, events: ['feed.followed'] },
  'api-key': {
    limit: API_KEY_LIMIT,
    events: [
      'api_key.saved',
      'api_key.deleted',
      'api_key.rejected',
      'ai_endpoint.saved',
      'ai_endpoint.deleted',
      'ai_endpoint.rejected',
    ],
  },
  import: { limit: IMPORT_LIMIT, events: ['book.imported'] },
  'article-save': { limit: ARTICLE_SAVE_LIMIT, events: ['article.saved'] },
  transcript: { limit: TRANSCRIPT_LIMIT, events: ['book.transcript_started'] },
} satisfies Record<string, EventQuota>

type EventKind = keyof typeof EVENT_QUOTAS

/**
 * Imports are counted when they finish, and transcripts as they start, so a refused one costs nothing: their callers
 * only check, under their own lock, and write the event themselves.
 */
type CheckedKind = 'import' | 'article-save' | 'transcript'

/** The kinds a request takes one reserved event of; the checked ones only check. */
export type EventTakeKind = Exclude<EventKind, CheckedKind>

export interface TakeOptions {
  now?: Date
  ip?: string | null
  /** What is known before the call; the reservation starts with it. */
  detail?: object
  /** For a kind with several events, which one the reservation is written as. */
  as?: AuditEvent
}

export type Refused = { ok: false; retryAt: Date }

export type Taken =
  | {
      ok: true
      /** Adds the outcome to the reservation's detail, optionally renaming it to another event the kind counts. */
      settle: (detail: object, event?: AuditEvent) => Promise<void>
    }
  | Refused

/** When `count` more units of `kind` fit in its window: null when they fit now. */
async function eventRetryAt(db: Db, userId: number, kind: EventKind, now: Date, count = 1): Promise<Date | null> {
  const { limit, events } = EVENT_QUOTAS[kind]
  const rows = await db<{ at: Date }[]>`
    select at from audit_events
    where user_id = ${userId} and event = any(${[...events]}::text[])
      and at > ${new Date(now.getTime() - limit.windowMs)}::timestamptz`
  return nextAllowedAt(
    rows.map((r) => r.at),
    { ...limit, max: limit.max - count + 1 },
    now,
  )
}

/** Checks and spends in one transaction, with the user row locked, so parallel takes queue behind each other. */
function locked<T>(pool: Pool, userId: number, spend: (tx: Db) => Promise<T>): Promise<T> {
  return pool.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for update`
    return spend(tx)
  }) as Promise<T>
}

/**
 * Checks that `count` units fit and writes a reservation for each, or none of them. `settle` adds the one outcome to
 * them all.
 */
function reserve(
  pool: Pool,
  userId: number,
  kind: EventTakeKind,
  count: number,
  { now = new Date(), ip = null, detail = {}, as }: TakeOptions,
): Promise<Taken> {
  return locked(pool, userId, async (tx): Promise<Taken> => {
    const retryAt = await eventRetryAt(tx, userId, kind, now, count)
    if (retryAt) return { ok: false, retryAt }
    const rows = await tx<{ id: string }[]>`
      insert into audit_events (user_id, event, ip, detail, at)
      select ${userId}::bigint, ${as ?? EVENT_QUOTAS[kind].events[0]}::text, ${ip}::inet,
        ${tx.json(detail as never)}::jsonb, ${now}::timestamptz
      from generate_series(1, ${count}::int)
      returning id`
    const ids = rows.map((row) => row.id)
    return {
      ok: true,
      settle: async (outcome, event) => {
        await pool`
          update audit_events set detail = detail || ${pool.json(outcome as never)}, event = coalesce(${event ?? null}, event)
          where id = any(${ids}::bigint[])`
      },
    }
  })
}

/**
 * Takes a unit of `kind` for the user before it is spent: with the user row locked, it checks the
 * limit and writes the reservation in one transaction, so parallel requests can't all pass the check.
 * A reservation counts whatever the outcome; the caller settles it with the outcome afterwards.
 * Speech takes `amount` read-aloud characters into its usage table, and has nothing to settle. Every online voice
 * counts toward the one limit; `counts` says whether they were ElevenLabs', which its cost line reads, or another's.
 */
export function take(
  pool: Pool,
  userId: number,
  kind: 'speech',
  options: { amount: number; now?: Date; counts?: CountedAs },
): Promise<{ ok: true } | Refused>
export function take(pool: Pool, userId: number, kind: EventTakeKind, options?: TakeOptions): Promise<Taken>
export function take(
  pool: Pool,
  userId: number,
  kind: EventTakeKind | 'speech',
  options: TakeOptions & { amount?: number; counts?: CountedAs } = {},
): Promise<Taken | { ok: true } | Refused> {
  const now = options.now ?? new Date()
  if (kind === 'speech') {
    /** The speech overload makes amount required. */
    const { amount, counts = 'elevenlabs' } = options as { amount: number; counts?: CountedAs }
    return locked(pool, userId, async (tx): Promise<{ ok: true } | Refused> => {
      const minutes = await usageSince(tx, userId, new Date(now.getTime() - SPEECH_LIMIT.windowMs))
      const retryAt = charactersRetryAt(minutes, amount, SPEECH_LIMIT, now)
      if (retryAt) return { ok: false, retryAt }
      await recordUsage(tx, userId, amount, now, counts)
      return { ok: true }
    })
  }
  return reserve(pool, userId, kind, 1, { ...options, now })
}

/**
 * Takes `count` units of `kind` at once, all or none, as `take` takes one: for a request that does as much as `count`
 * of them. Asking for more than the limit could ever hold is the caller's mistake, so it throws.
 */
export function takeMany(
  pool: Pool,
  userId: number,
  kind: EventTakeKind,
  count: number,
  options: TakeOptions = {},
): Promise<{ ok: true; settle: (detail: object) => Promise<void> } | Refused> {
  if (count < 1 || count > EVENT_QUOTAS[kind].limit.max) throw new RangeError(`can't take ${count} units of ${kind}`)
  return reserve(pool, userId, kind, count, options)
}

/**
 * When the user may next spend `kind`, or null when they may now: to skip the work before a `take` that would be
 * refused. It holds nothing, so only `take` decides.
 */
export const quotaRetryAt = (db: Db, userId: number, kind: EventTakeKind): Promise<Date | null> =>
  eventRetryAt(db, userId, kind, new Date())

/**
 * When the user may next spend `kind`, without taking a unit. For the kinds whose callers record the unit themselves,
 * as an import does when it finishes: the caller must already hold the user row's lock in `tx`.
 */
export function retryAtLocked(tx: Db, userId: number, kind: CheckedKind, now: Date): Promise<Date | null> {
  return eventRetryAt(tx, userId, kind, now)
}
