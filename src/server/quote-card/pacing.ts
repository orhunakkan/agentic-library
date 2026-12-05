import '@tanstack/react-start/server-only'
import { nextAllowedAt, QUOTE_CARD_LIMIT } from '../rate-limit.ts'

/** The most readers whose cards are remembered at once; the one who made a card longest ago is forgotten first. */
const READERS_MAX = 10_000

/** Each reader's quote cards in the last hour, in memory, as the public API's reads are paced: a restart only resets it. */
const cards = new Map<number, number[]>()

export function resetQuoteCardPacing(): void {
  cards.clear()
}

/** Counts one card for the reader, or answers when the next is allowed if they are over the limit. */
export function takeQuoteCard(userId: number, now = Date.now()): Date | null {
  const since = now - QUOTE_CARD_LIMIT.windowMs
  const recent = (cards.get(userId) ?? []).filter((t) => t > since)
  const retryAt = nextAllowedAt(
    recent.map((t) => new Date(t)),
    QUOTE_CARD_LIMIT,
    new Date(now),
  )
  if (retryAt) {
    cards.set(userId, recent)
    return retryAt
  }
  recent.push(now)
  cards.delete(userId)
  cards.set(userId, recent)
  while (cards.size > READERS_MAX) cards.delete(cards.keys().next().value as number)
  return null
}
