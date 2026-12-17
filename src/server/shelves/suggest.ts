import '@tanstack/react-start/server-only'
import { cleanShelfName, shelfNameKey } from '../../shared/shelves/shelves.ts'

/** One of the reader's shelves, and whether it is smart, which holds no books of its own. */
export interface ShelfChoice {
  name: string
  smart: boolean
}

/**
 * The shelves a model named, as they are kept: at most `max.all`, with at most `max.fresh` names that aren't in
 * `known`. One of `known` keeps its spelling, whatever the model's; smart shelves, duplicates, names no shelf can have
 * and what isn't text are dropped.
 */
export function pickShelves(
  names: readonly unknown[],
  known: readonly ShelfChoice[],
  max: { all: number; fresh: number },
): string[] {
  const choices = new Map(known.map((shelf) => [shelfNameKey(shelf.name), shelf]))
  const picked = new Map<string, string>()
  let fresh = 0
  for (const raw of names) {
    const name = typeof raw === 'string' ? cleanShelfName(raw) : null
    if (name === null) continue
    const key = shelfNameKey(name)
    const shelf = choices.get(key)
    if (picked.has(key) || shelf?.smart) continue
    if (!shelf && ++fresh > max.fresh) continue
    picked.set(key, shelf?.name ?? name)
  }
  return [...picked.values()].slice(0, max.all)
}
