import '@tanstack/react-start/server-only'
import { API_READ_LIMIT, nextAllowedAt } from '../rate-limit.ts'

/** The most readers whose reads are remembered at once; the one read longest ago is forgotten first. */
const READERS_MAX = 10_000

/**
 * Each reader's public API reads in the last hour, in memory, as the repository views are paced: no table, and a
 * restart only resets it.
 */
const reads = new Map<number, number[]>()

export function resetApiPacing(): void {
  reads.clear()
}

/** Counts one read for the reader, or answers when the next is allowed if they are over the limit. */
export function takeApiRead(userId: number, now = Date.now()): Date | null {
  const since = now - API_READ_LIMIT.windowMs
  const recent = (reads.get(userId) ?? []).filter((t) => t > since)
  const retryAt = nextAllowedAt(
    recent.map((t) => new Date(t)),
    API_READ_LIMIT,
    new Date(now),
  )
  if (retryAt) {
    reads.set(userId, recent)
    return retryAt
  }
  recent.push(now)
  reads.delete(userId)
  reads.set(userId, recent)
  while (reads.size > READERS_MAX) reads.delete(reads.keys().next().value as number)
  return null
}
