import '@tanstack/react-start/server-only'
import { NOTE_SAVE_LIMIT, nextAllowedAt } from '../rate-limit.ts'

/** The most readers whose recent saves are kept; past it, the one saved least recently is forgotten. */
const WRITERS_MAX = 10_000

/**
 * Each reader's note saves in the last minute, kept in memory. The server is one process, so the limit holds, and an
 * audit row for every auto-save would be too heavy.
 */
const saves = new Map<number, number[]>()

export function resetPacing(): void {
  saves.clear()
}

/** Takes one save for the reader, or answers when the next one is allowed. */
export function takeSave(userId: number, now = Date.now()): Date | null {
  const since = now - NOTE_SAVE_LIMIT.windowMs
  const recent = (saves.get(userId) ?? []).filter((t) => t > since)
  const retryAt = nextAllowedAt(
    recent.map((t) => new Date(t)),
    NOTE_SAVE_LIMIT,
    new Date(now),
  )
  if (retryAt) {
    saves.set(userId, recent)
    return retryAt
  }
  recent.push(now)
  saves.delete(userId)
  saves.set(userId, recent)
  while (saves.size > WRITERS_MAX) saves.delete(saves.keys().next().value as number)
  return null
}
