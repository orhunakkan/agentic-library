import { readItem, removeKeys, writeItem } from '~/client/lib/storage-keys'
import { parseThreadValue, type Thread } from '~/shared/ask/thread'
import { hasPrivateSlugPrefix } from '~/shared/content/book-slug'

/** The most turns this browser keeps of a book's conversation; the oldest go first. */
export const MAX_TURNS = 20
export const threadKey = (bookSlug: string) => `ask:${bookSlug}`
export const emptyThread = (): Thread => ({ v: 1, wholeBook: false, turns: [] })

/** A thread as local storage holds it: anything that isn't one reads as an empty thread. */
export function parseThread(raw: string | null): Thread {
  try {
    const thread = parseThreadValue(raw ? JSON.parse(raw) : null)
    return thread ? { ...thread, turns: thread.turns.slice(-MAX_TURNS) } : emptyThread()
  } catch {
    return emptyThread()
  }
}

export function loadThread(storage: Storage | null, bookSlug: string): Thread {
  return parseThread(readItem(storage, threadKey(bookSlug)))
}

export function saveThread(storage: Storage | null, bookSlug: string, thread: Thread): boolean {
  return writeItem(storage, threadKey(bookSlug), JSON.stringify({ ...thread, turns: thread.turns.slice(-MAX_TURNS) }))
}

export function clearThread(storage: Storage | null, bookSlug: string): void {
  try {
    storage?.removeItem(threadKey(bookSlug))
  } catch {}
}

export function clearPrivateThreads(storage: Storage | null): void {
  removeKeys(storage, (key) => key.startsWith(threadKey('')) && hasPrivateSlugPrefix(key.slice(threadKey('').length)))
}
