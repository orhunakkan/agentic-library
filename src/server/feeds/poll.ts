import '@tanstack/react-start/server-only'
import type { FeedProblem } from '../../shared/feeds/contract.ts'
import { fetchOptions } from '../articles/actions.ts'
import { fetchFeed, type WebFetchOptions } from '../articles/web-fetch.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { logError } from '../redact.ts'
import { readFeed } from './parse.ts'
import { FEED_COLUMNS, type FeedRow, type RawFeed, storeItems, toFeedRow } from './store.ts'

/** The most feeds one run takes. */
export const POLL_BATCH = 25
/** The feeds a run fetches at once. */
export const POLL_AT_ONCE = 4
/** Failures in a row after which Folio stops checking a feed: with the backoff, about ten days. */
export const MAX_FAILURES = 14

/**
 * Records a check that read the feed, or found it unchanged: checked now, next in an hour, and no longer failing.
 * A feed that read also keeps its new validators, title and site.
 */
async function checked(
  db: Db,
  feed: FeedRow,
  read?: { etag: string | null; lastModified: string | null; title: string; siteUrl: string | null },
) {
  await db`
    update feeds set checked_at = now(), next_check_at = now() + interval '1 hour', failures = 0, problem = null,
      etag = ${read ? read.etag : feed.etag}, last_modified = ${read ? read.lastModified : feed.lastModified},
      title = ${read?.title ?? feed.title}, site_url = ${read ? read.siteUrl : feed.siteUrl}
    where id = ${feed.id}`
}

/**
 * Checks one feed with its stored validators. New posts are stored (at most 50); an unchanged feed (304) only moves
 * its times. A failure counts one more, and the next check waits twice as long each time, from 2 hours up to a day;
 * 14 failures in a row, or a 410, stop the feed. Answers how many new posts were stored.
 */
export async function pollFeed(db: Pool, feed: FeedRow, options: WebFetchOptions): Promise<number> {
  const fetched = await fetchFeed(feed.url, {
    ...options,
    ...(feed.etag ? { etag: feed.etag } : {}),
    ...(feed.lastModified ? { lastModified: feed.lastModified } : {}),
  })
  const read =
    fetched.ok && !fetched.notModified && readFeed(fetched.body, fetched.contentType, fetched.finalUrl, options)
  if (fetched.ok && (fetched.notModified || read)) {
    if (!read) {
      await checked(db, feed)
      return 0
    }
    return (await db.begin(async (tx) => {
      const added = await storeItems(tx, feed.id, feed.userId, read.items, { first: false })
      await checked(tx, feed, { ...read, etag: fetched.etag, lastModified: fetched.lastModified })
      return added
    })) as number
  }
  await failed(db, feed.id, fetched.ok ? 'unreadable' : fetched.problem, !fetched.ok && fetched.gone === true)
  return 0
}

/**
 * Records a failed check: one more failure, the problem, and a wait twice as long as the last, from 2 hours up to a
 * day. 14 failures in a row, or a feed that is gone, stop it.
 */
async function failed(db: Db, feedId: string, problem: FeedProblem, gone: boolean) {
  await db`
    update feeds set failures = least(failures + 1, 1000), problem = ${problem}, checked_at = now(),
      next_check_at = now() + least(interval '24 hours', interval '1 hour' * power(2, least(failures + 1, 10))),
      stopped_at = case when ${gone} or failures + 1 >= ${MAX_FAILURES} then now() else stopped_at end
    where id = ${feedId}`
}

/**
 * Checks the leased feeds, 4 at a time, giving up each lease when its check ends, whatever happened. A check that
 * throws, such as a post the table refuses, counts as a failure, so the feed backs off instead of staying due.
 */
async function pollLeased(db: Pool, feeds: readonly FeedRow[], options: WebFetchOptions): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < feeds.length) {
      const feed = feeds[next++] as FeedRow
      try {
        await pollFeed(db, feed, options)
      } catch (error) {
        logError('feed poll', error)
        await failed(db, feed.id, 'unreadable', false).catch((failure) => logError('feed poll failure', failure))
      } finally {
        await db`update feeds set polling_since = null where id = ${feed.id}`.catch((error) =>
          logError('feed poll lease', error),
        )
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(POLL_AT_ONCE, feeds.length) }, worker))
}

/**
 * Takes up to 25 due feeds of readers seen in the last 30 days and checks them. Each is leased (`polling_since`) in the
 * statement that takes it, with `skip locked`, so two processes never check one feed at once; a lease older than 10
 * minutes belongs to a process that died, and is taken over. Answers how many feeds were taken.
 */
export async function pollDueFeeds(db: Pool, options: WebFetchOptions): Promise<number> {
  const rows = await db<RawFeed[]>`
    update feeds set polling_since = now()
    where id in (
      select f.id from feeds f
      where f.stopped_at is null and f.next_check_at <= now()
        and (f.polling_since is null or f.polling_since < now() - interval '10 minutes')
        and exists (
          select 1 from sessions s where s.user_id = f.user_id and s.last_seen_at > now() - interval '30 days')
      order by f.next_check_at limit ${POLL_BATCH} for update skip locked)
    returning ${FEED_COLUMNS(db)}`
  await pollLeased(db, rows.map(toFeedRow), options)
  return rows.length
}

/** Every due feed's check, as the poller runs it. */
export const pollAllDue = () => pollDueFeeds(getDb(), fetchOptions())

/**
 * Checks, in the background, the reader's feeds not checked in the last 15 minutes, due or not, but a failing feed
 * only once its backoff is over, so reloading the page can't stop a feed early. It uses the same
 * lease as `pollDueFeeds`, so a reader back after their feeds were paused gets new posts soon after opening the Feed.
 * Answers the background check, which never rejects, or null when there was nothing to check. Never throws.
 */
export async function pollReaderSoon(
  userId: number,
  options: WebFetchOptions = fetchOptions(),
  db: Pool = getDb(),
): Promise<Promise<void> | null> {
  try {
    const rows = await db<RawFeed[]>`
      update feeds set polling_since = now()
      where id in (
        select id from feeds
        where user_id = ${userId} and stopped_at is null
          and (checked_at is null or checked_at < now() - interval '15 minutes')
          and (failures = 0 or next_check_at <= now())
          and (polling_since is null or polling_since < now() - interval '10 minutes')
        for update skip locked)
      returning ${FEED_COLUMNS(db)}`
    if (!rows.length) return null
    return pollLeased(db, rows.map(toFeedRow), options).catch((error) => logError('feed poll', error))
  } catch (error) {
    logError('feed poll', error)
    return null
  }
}
