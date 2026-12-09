import '@tanstack/react-start/server-only'
import { KOSYNC_LIMIT, KOSYNC_SIGN_IN_LIMIT, type Limit, nextAllowedAt } from '../rate-limit.ts'

/** The most keys, or address and username pairs, remembered at once; the one seen longest ago is forgotten first. */
const PACED_MAX = 10_000

/** Counts events per key within a limit's window, in memory: no table, and a restart only resets it. */
function pacer(limit: Limit) {
  const seen = new Map<string, number[]>()
  const recent = (key: string, now: number) => (seen.get(key) ?? []).filter((t) => t > now - limit.windowMs)
  const retryAt = (times: readonly number[], now: number) =>
    nextAllowedAt(
      times.map((t) => new Date(t)),
      limit,
      new Date(now),
    )
  return {
    /** When the next event is allowed, or null when one is allowed now. */
    blocked: (key: string, now = Date.now()) => retryAt(recent(key, now), now),
    /** Counts one event, answering when the next is allowed if this one is past the limit (and not counted). */
    take(key: string, now = Date.now()): Date | null {
      const times = recent(key, now)
      const next = retryAt(times, now)
      if (next) return next
      times.push(now)
      seen.delete(key)
      seen.set(key, times)
      while (seen.size > PACED_MAX) seen.delete(seen.keys().next().value as string)
      return null
    },
    clear: () => seen.clear(),
  }
}

const requests = pacer(KOSYNC_LIMIT)
/** Failed KOReader sign-ins, by address and username together. */
export const failedSignIns = pacer(KOSYNC_SIGN_IN_LIMIT)

export function resetKosyncPacing(): void {
  requests.clear()
  failedSignIns.clear()
}

/** Counts one request with an e-reader key, or answers when the next is allowed past 600 an hour. */
export const takeSyncRequest = (keyId: string, now = Date.now()) => requests.take(keyId, now)
