import '@tanstack/react-start/server-only'
import { retryAfterSeconds } from '../readwise/client.ts'

const MINUTE = 60
const HOUR = 60 * MINUTE

/** How long after each failed try the next one comes: eight tries over about two days. */
export const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR] as const

/** How long the tries of one delivery last, at least. */
export const ALL_TRIES = RETRY_AFTER.reduce((sum, wait) => sum + wait, 0)

export const GONE = 410
/** The answers whose `Retry-After` is honoured: too many requests, and down for now. */
const BUSY = new Set([429, 503])

/**
 * Seconds to wait before retrying a failed webhook delivery after `attempts` failures (1-based), or `null` when no
 * more retries remain (410 Gone or max attempts reached). Honours `Retry-After` on 429/503 without going below the
 * scheduled backoff.
 */
export function retryDelaySeconds(
  attempts: number,
  status: number | null,
  retryAfter: string | null,
  nowMs: number,
): number | null {
  if (!Number.isInteger(attempts) || attempts < 1 || status === GONE) return null
  const wait = RETRY_AFTER[attempts - 1]
  if (wait === undefined) return null
  const asked = status !== null && BUSY.has(status)
  return asked ? Math.max(wait, retryAfterSeconds(retryAfter, nowMs)) : wait
}
