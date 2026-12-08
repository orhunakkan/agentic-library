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

/**
 * A conversation kept in the account that hasn't reached it yet: a copy in this browser under its book and id, written
 * with each change and removed once a save succeeds, so a failed save, a closed tab or another conversation opened
 * meanwhile loses nothing. The keeper sends what is left the next time the book's conversation moves into the account.
 */
const UNSAVED_PREFIX = 'ask-unsaved:'
const unsavedPrefix = (bookSlug: string) => `${UNSAVED_PREFIX}${bookSlug}:`

export function saveUnsaved(storage: Storage | null, bookSlug: string, id: string, thread: Thread): void {
  writeItem(storage, `${unsavedPrefix(bookSlug)}${id}`, JSON.stringify(thread))
}

export function clearUnsaved(storage: Storage | null, bookSlug: string, id: string): void {
  removeKeys(storage, (key) => key === `${unsavedPrefix(bookSlug)}${id}`)
}

/** The book's unsaved copies, in the order storage lists them; one that doesn't read as a thread is left out. */
export function unsavedThreads(storage: Storage | null, bookSlug: string): { id: string; thread: Thread }[] {
  const prefix = unsavedPrefix(bookSlug)
  const found: { id: string; thread: Thread }[] = []
  try {
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage?.key(i)
      if (!key?.startsWith(prefix)) continue
      const raw = readItem(storage, key)
      let value: unknown = null
      try {
        value = raw ? JSON.parse(raw) : null
      } catch {}
      const thread = parseThreadValue(value)
      if (thread) found.push({ id: key.slice(prefix.length), thread })
    }
  } catch {}
  return found
}

/** Forgets every unsaved copy, of every book: on sign-out, and when the reader deletes what was kept. */
export function clearUnsavedThreads(storage: Storage | null): void {
  removeKeys(storage, (key) => key.startsWith(UNSAVED_PREFIX))
}
