/**
 * The keys read aloud reads from memory rather than a book: a repository's file (`repo:`) and a day's daily review
 * (`review:`). Such a key keeps no place and syncs none, says no chapter intro, offers no listening bookmark and asks
 * for no cloud voice, as the server knows no book by it.
 */
const PREFIXES = ['repo:', 'review:'] as const

export const isMemorySpeechKey = (key: string) => PREFIXES.some((prefix) => key.startsWith(prefix))
