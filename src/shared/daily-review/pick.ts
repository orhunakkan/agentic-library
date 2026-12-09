import { compareCodeUnits } from '../lib/natural-order.ts'

/** How many highlights a day a reader can choose: 0 turns the daily review off. */
export const DAILY_SIZES = [0, 3, 5, 10, 15] as const

export type DailySize = (typeof DAILY_SIZES)[number]

export const DEFAULT_DAILY_SIZE: DailySize = 5

export function isDailySize(value: unknown): value is DailySize {
  return DAILY_SIZES.some((size) => size === value)
}

/** A highlight that could come back today. */
export interface ReviewCandidate {
  id: string
  /** The book's slug. */
  book: string
  /** When it is due again; null for a highlight never shown. */
  dueAt: string | null
}

/** FNV-1a, 32-bit, of a string's UTF-16 units: a stable hash for a seeded order, not for security. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** `keys` in the order the seed gives them, ties broken by the key, so the same seed always gives the same order. */
function seeded(keys: readonly string[], seed: string): string[] {
  const ranks = new Map(keys.map((key) => [key, fnv1a(`${seed}:${key}`)]))
  return [...keys].sort((a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0) || compareCodeUnits(a, b))
}

/** A book's highlights in the order the day takes them: due ones first, earliest due first, then new ones seeded. */
function bookQueue(highlights: readonly ReviewCandidate[], seed: string): string[] {
  const dueOnes = highlights
    .filter((highlight) => highlight.dueAt !== null)
    .sort((a, b) => Date.parse(a.dueAt ?? '') - Date.parse(b.dueAt ?? '') || (a.id < b.id ? -1 : 1))
    .map((highlight) => highlight.id)
  const newOnes = highlights.filter((highlight) => highlight.dueAt === null).map((highlight) => highlight.id)
  return [...dueOnes, ...seeded(newOnes, seed)]
}

/**
 * The highlights for a reader's day, at most `size`: the books in a seeded order, then one highlight from each book
 * in turn, so a book with hundreds of highlights doesn't fill every day. The seed is `${userId}:${day}`, so a day's
 * picks can be made again from the same candidates.
 */
export function pickDaily(candidates: readonly ReviewCandidate[], options: { size: number; seed: string }): string[] {
  const byBook = new Map<string, ReviewCandidate[]>()
  for (const candidate of candidates) {
    const list = byBook.get(candidate.book)
    if (list) list.push(candidate)
    else byBook.set(candidate.book, [candidate])
  }
  const queues = seeded([...byBook.keys()], options.seed).map((book) => bookQueue(byBook.get(book) ?? [], options.seed))
  const picks: string[] = []
  for (let round = 0; picks.length < options.size; round++) {
    const taken = queues.flatMap((queue) => (round < queue.length ? [queue[round] as string] : []))
    if (!taken.length) break
    picks.push(...taken.slice(0, options.size - picks.length))
  }
  return picks
}
