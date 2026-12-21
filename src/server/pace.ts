import '@tanstack/react-start/server-only'
import type { Db, Pool } from './db.ts'
import {
  AI_REPORT_LIMIT,
  API_READ_LIMIT,
  API_WRITE_LIMIT,
  ARTICLE_FETCH_LIMIT,
  ARTICLE_PICTURE_LIMIT,
  GUTENBERG_FILE_LIMIT,
  GUTENBERG_SEARCH_LIMIT,
  KOSYNC_LIMIT,
  KOSYNC_SIGN_IN_ADDRESS_LIMIT,
  KOSYNC_SIGN_IN_LIMIT,
  type Limit,
  NOTE_SAVE_LIMIT,
  OAUTH_AUTHORIZE_LIMIT,
  OAUTH_REFRESH_LIMIT,
  QUOTE_CARD_LIMIT,
  REPO_VIEW_LIMIT,
  WEBHOOK_TEST_LIMIT,
} from './rate-limit.ts'

/**
 * Limits on requests too frequent to count as audit events (those are `quota.ts`'s), counted in `pace_events` so that
 * every app process sees the same count: kept in memory, two processes behind one proxy would each allow the whole
 * limit (#154). Each is counted by a key: a reader's id, an e-reader key's or a connected app's id, or an address and username.
 */
export const PACERS = {
  /** Public API and OPDS reads, by reader. */
  'api-read': API_READ_LIMIT,
  /** Public API writes, by reader. */
  'api-write': API_WRITE_LIMIT,
  /** Quote card images, by reader. */
  'quote-card': QUOTE_CARD_LIMIT,
  /** KOReader progress sync requests, by e-reader key. */
  kosync: KOSYNC_LIMIT,
  /** Failed KOReader sign-ins, by address and username together. */
  'kosync-sign-in': KOSYNC_SIGN_IN_LIMIT,
  /** Failed KOReader sign-ins, by network alone, so new usernames can't make rows without end. */
  'kosync-sign-in-address': KOSYNC_SIGN_IN_ADDRESS_LIMIT,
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
  /** Tests sent from the Webhooks page, by reader. */
  'webhook-test': WEBHOOK_TEST_LIMIT,
  /** Reports of AI answers, by reader. */
  'ai-report': AI_REPORT_LIMIT,
  /** Apps' requests to connect that a reader opened or answered, by reader. */
  'oauth-authorize': OAUTH_AUTHORIZE_LIMIT,
  /** Refreshes of a connected app's tokens, by connection. */
  'oauth-refresh': OAUTH_REFRESH_LIMIT,
} satisfies Record<string, Limit>

export type Pacer = keyof typeof PACERS

/** The first half of the advisory lock taken per pacer and key: "pace" in ASCII, apart from the scheduler's locks. */
const LOCK_CLASS = 0x70616365

/**
 * When `key` may next be counted by `pacer`, or null when it may be now: with `max` events in the window, when the
 * oldest of the newest `max` leaves it. One row is read, however many the window holds.
 */
async function retryAt(db: Db, pacer: Pacer, key: string, now: Date): Promise<Date | null> {
  const { max, windowMs } = PACERS[pacer]
  const [row] = await db<{ at: Date }[]>`
    select at from pace_events
    where pacer = ${pacer} and key = ${key} and at > ${new Date(now.getTime() - windowMs)}
    order by at desc offset ${max - 1} limit 1`
  return row ? new Date(row.at.getTime() + windowMs) : null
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

/** Takes back the last event counted for `key`, for a request that was counted and then couldn't be tried. */
export async function givePaceBack(db: Db, pacer: Pacer, key: string): Promise<void> {
  await db`
    delete from pace_events where ctid = (
      select ctid from pace_events where pacer = ${pacer} and key = ${key} order by at desc limit 1)`
}

/** Deletes each pacer's events once they are out of its window, so the table holds at most a window of each. */
export async function sweepPaceEvents(db: Db, now = new Date()): Promise<void> {
  for (const [pacer, { windowMs }] of Object.entries(PACERS))
    await db`delete from pace_events where pacer = ${pacer} and at <= ${new Date(now.getTime() - windowMs)}`
}
