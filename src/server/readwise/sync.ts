import '@tanstack/react-start/server-only'
import { hasKey } from '../api-keys.ts'
import type { Db } from '../db.ts'

/** A new token gets a fresh start: no pause for a refused token, and no wait after a 429 or an outage. */
export async function readwiseTokenSaved(db: Db, userId: number): Promise<void> {
  await db`update readwise_sync set paused = null, last_error = null, next_attempt_at = null where user_id = ${userId}`
}

/**
 * Forgets how far Folio got, so saving a token again sends every highlight from the start. Readwise knows each
 * highlight by its link, so sending one again doesn't make a copy.
 */
export async function readwiseTokenDeleted(db: Db, userId: number): Promise<void> {
  await db`delete from readwise_sync where user_id = ${userId}`
}

/** What the Readwise section says about sending: how many went and when, how many wait, and why sending stopped. */
export interface ReadwiseStatus {
  sent: number
  lastSentAt: string | null
  /** Highlights changed since the last one Readwise accepted, so not sent yet. */
  waiting: number
  /** Readwise refused the token; nothing is sent until a new one is saved. */
  paused: boolean
  lastError: 'busy' | 'unavailable' | null
  /** When Folio tries again after a 429 or an outage; null once that time has passed. */
  nextAttemptAt: string | null
}

/** The reader's Readwise sending as the API keys page shows it; null when they have no Readwise token. */
export async function readwiseStatus(db: Db, userId: number): Promise<ReadwiseStatus | null> {
  if (!(await hasKey(db, userId, 'readwise'))) return null
  const [row] = await db<
    {
      sent: number | null
      last_sent_at: Date | null
      paused: string | null
      last_error: 'busy' | 'unavailable' | null
      next_attempt_at: Date | null
      waiting: string
    }[]
  >`
    select s.sent, s.last_sent_at, s.paused, s.last_error,
      case when s.next_attempt_at > now() then s.next_attempt_at end as next_attempt_at,
      (select count(*) from highlights h
        where h.user_id = ${userId}
          and (s.sent_through_at is null or (h.updated_at, h.id) > (s.sent_through_at, s.sent_through_id))) as waiting
    from (select ${userId}::bigint as user_id) as reader
      left join readwise_sync s on s.user_id = reader.user_id`
  return {
    sent: row?.sent ?? 0,
    lastSentAt: row?.last_sent_at?.toISOString() ?? null,
    waiting: Number(row?.waiting ?? 0),
    paused: Boolean(row?.paused),
    lastError: row?.last_error ?? null,
    nextAttemptAt: row?.next_attempt_at?.toISOString() ?? null,
  }
}
