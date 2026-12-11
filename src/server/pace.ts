import '@tanstack/react-start/server-only'
import type { Db, Pool } from './db.ts'
import {
  API_READ_LIMIT,
  ARTICLE_FETCH_LIMIT,
  ARTICLE_PICTURE_LIMIT,
  GUTENBERG_FILE_LIMIT,
  GUTENBERG_SEARCH_LIMIT,
  KOSYNC_LIMIT,
  KOSYNC_SIGN_IN_LIMIT,
  type Limit,
  NOTE_SAVE_LIMIT,
  nextAllowedAt,
  QUOTE_CARD_LIMIT,
  REPO_VIEW_LIMIT,
} from './rate-limit.ts'

/**
 * Limits on requests too frequent to count as audit events (those are `quota.ts`'s), counted in `pace_events` so that
 * every app process sees the same count: kept in memory, two processes behind one proxy would each allow the whole
 * limit (#154). Each is counted by a key: a reader's id, an e-reader key's id, or an address and username.
 */
export const PACERS = {
  /** Public API and OPDS reads, by reader. */
  'api-read': API_READ_LIMIT,
  /** Quote card images, by reader. */
  'quote-card': QUOTE_CARD_LIMIT,
  /** KOReader progress sync requests, by e-reader key. */
  kosync: KOSYNC_LIMIT,
  /** Failed KOReader sign-ins, by address and username together. */
  'kosync-sign-in': KOSYNC_SIGN_IN_LIMIT,
  /** Project Gutenberg searches, by reader. */
  'gutenberg-search': GUTENBERG_SEARCH_LIMIT,
  /** Project Gutenberg downloads, by reader. */
  'gutenberg-file': GUTENBERG_FILE_LIMIT,
  /** Article pages fetched, for a reader saving an article or following a feed. */
  'article-page': ARTICLE_FETCH_LIMIT,
  /** Pictures fetched for a reader's article preview. */
  'article-picture': ARTICLE_PICTURE_LIMIT,
  /** Note saves, creates and renames, by reader. */
  'note-save': NOTE_SAVE_LIMIT,
  /** Repository files and folders viewed, by reader. */
  'repo-view': REPO_VIEW_LIMIT,
} satisfies Record<string, Limit>

export type Pacer = keyof typeof PACERS

/** How long events are kept: a day, longer than any pacer's window. */
const KEEP_MS = 24 * 60 * 60_000

/** The first half of the advisory lock taken per pacer and key: "pace" in ASCII, apart from the scheduler's locks. */
const LOCK_CLASS = 0x70616365

/** When `key` may next be counted by `pacer`, from the events still in its window; null when it may be now. */
async function retryAt(db: Db, pacer: Pacer, key: string, now: Date): Promise<Date | null> {
  const limit = PACERS[pacer]
  const rows = await db<{ at: Date }[]>`
    select at from pace_events
    where pacer = ${pacer} and key = ${key} and at > ${new Date(now.getTime() - limit.windowMs)}`
  return nextAllowedAt(
    rows.map((row) => row.at),
    limit,
    now,
  )
}

/**
 * Counts one event for `key`, or answers when the next is allowed if it is at the limit (and doesn't count it). The
 * check and the count happen under an advisory lock on the pacer and key, so requests at once, in one process or two,
 * can't all pass the last place.
 */
export function takePace(pool: Pool, pacer: Pacer, key: string, now = new Date()): Promise<Date | null> {
  return pool.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK_CLASS}::int, hashtext(${`${pacer} ${key}`}))`
    const until = await retryAt(tx, pacer, key, now)
    if (until) return until
    await tx`insert into pace_events (pacer, key, at) values (${pacer}, ${key}, ${now})`
    return null
  }) as Promise<Date | null>
}

/** Deletes events over a day old, which no pacer's window reaches. */
export async function sweepPaceEvents(db: Db, now = new Date()): Promise<void> {
  await db`delete from pace_events where at < ${new Date(now.getTime() - KEEP_MS)}`
}
