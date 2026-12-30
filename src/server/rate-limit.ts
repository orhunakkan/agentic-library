import { BOOK_DOWNLOADS_PER_HOUR, IMPORTS_PER_HOUR } from '../shared/import/limits.ts'

export interface Limit {
  max: number
  windowMs: number
  blockMs: number
}

const MINUTE = 60_000

/** Failed sign-ins for one username from one network (an IPv4 address, or an IPv6 /64) before it is locked there. */
export const USERNAME_LIMIT: Limit = { max: 5, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE }
/**
 * Failed sign-ins for one username from all addresses before it is locked everywhere but the networks that signed in
 * to it in the last 30 days: slows guessing from many addresses, without letting 5 failures lock anyone out.
 */
export const USERNAME_CEILING: Limit = { max: 50, windowMs: 60 * MINUTE, blockMs: 60 * MINUTE }
export const IP_LIMIT: Limit = { max: 30, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE }
export const API_KEY_LIMIT: Limit = { max: 10, windowMs: 60 * MINUTE, blockMs: 0 }
export const IMPORT_LIMIT: Limit = { max: IMPORTS_PER_HOUR, windowMs: 60 * MINUTE, blockMs: 0 }

export const ASK_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }

/** X-Ray chapters built per reader: a whole long book fits in an hour, and a runaway loop can't drain a key. */
export const XRAY_LIMIT: Limit = { max: 200, windowMs: 60 * MINUTE, blockMs: 0 }

/**
 * AI calls on handwritten notes per reader: a page read, a summary or cards each count one. The reader pays their own
 * provider, so the cap only protects Folio's server, which draws each page it sends.
 */
export const NOTE_AI_LIMIT: Limit = { max: 120, windowMs: 60 * MINUTE, blockMs: 0 }

/** Articles summarised per reader on their own AI key: as many as they can save in an hour. */
export const ARTICLE_SUMMARY_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }

/**
 * Requests for shelves and tags made from the Organise page per reader, on their own AI key. Each asks about several
 * items, and one press makes at most 20.
 */
export const ORGANISE_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }

/**
 * Transcripts of audiobooks started or gone on with a day, per reader. Each sends hours of sound, to a server readers
 * share or on the reader's own OpenAI key.
 */
export const TRANSCRIPT_LIMIT: Limit = { max: 20, windowMs: 24 * 60 * MINUTE, blockMs: 0 }

export const LOOKUP_LIMIT: Limit = { max: 30, windowMs: 60 * MINUTE, blockMs: 0 }

export const WORD_LOOKUP_LIMIT: Limit = { max: 300, windowMs: 60 * MINUTE, blockMs: 0 }

/** Reads of the public API (/api/v1/), by token or cookie, per reader. */
export const API_READ_LIMIT: Limit = { max: 600, windowMs: 60 * MINUTE, blockMs: 0 }
/** Writes through the public API, per reader: a count of their own, so an import of highlights doesn't use up reads. */
export const API_WRITE_LIMIT: Limit = { max: 600, windowMs: 60 * MINUTE, blockMs: 0 }
/** KOReader's progress sync: requests an hour for one e-reader key, about one every 6 seconds. */
export const KOSYNC_LIMIT: Limit = { max: 600, windowMs: 60 * MINUTE, blockMs: 0 }
/** KOReader's progress sync: failed sign-ins by one address and username in 10 minutes before a wrong key gets 429. */
export const KOSYNC_SIGN_IN_LIMIT: Limit = { max: 30, windowMs: 10 * MINUTE, blockMs: 0 }
/**
 * KOReader's progress sync: failed sign-ins from one network (an IPv4 address, or an IPv6 /64) in 10 minutes, whatever
 * usernames it sends, before a wrong key gets 429. Each failure is a row in Postgres, so this bounds what anyone can
 * make the database write.
 */
export const KOSYNC_SIGN_IN_ADDRESS_LIMIT: Limit = { max: 120, windowMs: 10 * MINUTE, blockMs: 0 }

/** Requests from apps to connect (/oauth/authorize), per reader: each may have Folio fetch the app's document. */
export const OAUTH_AUTHORIZE_LIMIT: Limit = { max: 30, windowMs: 15 * MINUTE, blockMs: 0 }

/** Refreshes of one connected app's tokens, which last an hour each: enough for an app that runs in many places. */
export const OAUTH_REFRESH_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }

/** Quote card images (/account/highlights/image/), per reader: each takes a few tens of milliseconds of CPU. */
export const QUOTE_CARD_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }

export const EXPORT_LIMIT: Limit = { max: 10, windowMs: 60 * MINUTE, blockMs: 0 }

/** Books downloaded as EPUB, each built in memory from the stored pages. */
export const BOOK_DOWNLOAD_LIMIT: Limit = { max: BOOK_DOWNLOADS_PER_HOUR, windowMs: 60 * MINUTE, blockMs: 0 }

export const TRANSLATE_LIMIT: Limit = { max: 120, windowMs: 60 * MINUTE, blockMs: 0 }

export const EMAIL_VERIFY_LIMIT: Limit = { max: 5, windowMs: 60 * MINUTE, blockMs: 0 }

export const RESET_ACCOUNT_LIMIT: Limit = { max: 3, windowMs: 60 * MINUTE, blockMs: 0 }

export const RESET_IP_LIMIT: Limit = { max: 20, windowMs: 60 * MINUTE, blockMs: 0 }

export const SIGNUP_IP_LIMIT: Limit = { max: 5, windowMs: 60 * MINUTE, blockMs: 0 }

export const SIGNUP_ADDRESS_LIMIT: Limit = { max: 3, windowMs: 24 * 60 * MINUTE, blockMs: 0 }

export const SIGNUP_DAILY_LIMIT: Limit = { max: 30, windowMs: 24 * 60 * MINUTE, blockMs: 0 }

export const PASSKEY_CHALLENGE_LIMIT: Limit = { max: 30, windowMs: 15 * MINUTE, blockMs: 0 }

/** Trips to the single sign-on provider started per IP, counted from `oidc_states`. */
export const OIDC_START_LIMIT: Limit = { max: 30, windowMs: 15 * MINUTE, blockMs: 0 }

export const REPO_ADD_LIMIT: Limit = { max: 30, windowMs: 60 * MINUTE, blockMs: 0 }
export const REPO_REFRESH_LIMIT: Limit = { max: 120, windowMs: 60 * MINUTE, blockMs: 0 }

export const REPO_VIEW_LIMIT: Limit = { max: 600, windowMs: 60 * MINUTE, blockMs: 0 }

export const ARTICLE_FETCH_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }
export const ARTICLE_PICTURE_LIMIT: Limit = { max: 1200, windowMs: 60 * MINUTE, blockMs: 0 }
export const ARTICLE_SAVE_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }
/** Feeds followed per reader, counted by the audit event; each follow fetches up to 6 addresses. */
export const FEED_FOLLOW_LIMIT: Limit = { max: 30, windowMs: 60 * MINUTE, blockMs: 0 }

/** Searches of Project Gutenberg's free books per reader, kept in memory like the article fetches. */
export const GUTENBERG_SEARCH_LIMIT: Limit = { max: 60, windowMs: 60 * MINUTE, blockMs: 0 }
/** Project Gutenberg books downloaded per reader: twice the imports an hour, as some are looked at and left. */
export const GUTENBERG_FILE_LIMIT: Limit = { max: 20, windowMs: 60 * MINUTE, blockMs: 0 }

/** Messages delivered to a reader's Folio email address a day, the bound on what anyone who has it can send. */
export const MAIL_IN_LIMIT: Limit = { max: 100, windowMs: 24 * 60 * MINUTE, blockMs: 0 }

/** Content-Security-Policy reports logged per address, so a page in a loop, or anyone, can't flood the log. */
export const CSP_REPORT_LIMIT: Limit = { max: 20, windowMs: MINUTE, blockMs: 0 }

/** Note saves, creates and renames: enough that auto-save, a second after each stroke, never reaches it. */
export const NOTE_SAVE_LIMIT: Limit = { max: 120, windowMs: MINUTE, blockMs: 0 }
/** Tests a reader sends from the Webhooks page, each a request this server makes at once. */
export const WEBHOOK_TEST_LIMIT: Limit = { max: 10, windowMs: 60 * MINUTE, blockMs: 0 }

/** Reports of AI answers a reader sends, each an email to the site's contact. */
export const AI_REPORT_LIMIT: Limit = { max: 20, windowMs: 60 * MINUTE, blockMs: 0 }

export function lookback(limit: Limit): number {
  return limit.windowMs + limit.blockMs
}

export function blockedUntil(times: readonly Date[], limit: Limit, now: Date): Date | null {
  const sorted = times.map((t) => t.getTime()).sort((a, b) => a - b)
  let until = Number.NEGATIVE_INFINITY
  for (let i = limit.max - 1; i < sorted.length; i++) {
    const last = sorted[i] as number
    const first = sorted[i - (limit.max - 1)] as number
    if (last - first <= limit.windowMs) until = Math.max(until, last + limit.blockMs)
  }
  return until > now.getTime() ? new Date(until) : null
}

export function overLimit(times: readonly Date[], limit: Limit, now: Date): boolean {
  return nextAllowedAt(times, limit, now) !== null
}

export function nextAllowedAt(times: readonly Date[], limit: Limit, now: Date): Date | null {
  const since = now.getTime() - limit.windowMs
  const inside = times
    .map((t) => t.getTime())
    .filter((t) => t > since)
    .sort((a, b) => a - b)
  if (inside.length < limit.max) return null
  return new Date((inside[inside.length - limit.max] as number) + limit.windowMs)
}

/** An hour of read aloud at 4×, the top speed, at about 15 characters a second, with a tenth to spare. */
export const SPEECH_LIMIT: Limit = { max: 240_000, windowMs: 60 * MINUTE, blockMs: 0 }

export function charactersRetryAt(
  minutes: readonly { minute: Date; characters: number }[],
  adding: number,
  limit: Limit,
  now: Date,
): Date | null {
  const inside = minutes
    .filter((entry) => entry.minute.getTime() + MINUTE > now.getTime() - limit.windowMs)
    .sort((a, b) => a.minute.getTime() - b.minute.getTime())
  let total = inside.reduce((sum, entry) => sum + entry.characters, 0)
  if (total + adding <= limit.max) return null
  for (const entry of inside) {
    total -= entry.characters
    if (total + adding <= limit.max) return new Date(entry.minute.getTime() + MINUTE + limit.windowMs)
  }
  return new Date(now.getTime() + limit.windowMs)
}
