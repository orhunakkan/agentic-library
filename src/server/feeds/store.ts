import '@tanstack/react-start/server-only'
import { type FeedItemState, type FeedProblem, MAX_FEEDS } from '../../shared/feeds/contract.ts'
import { isUuid } from '../../shared/uuid.ts'
import type { Db, Pool } from '../db.ts'
import type { FeedEntry } from './parse.ts'

/** The posts of a first fetch shown as new; the feed's older posts are kept dismissed, so later checks skip them. */
export const FIRST_NEW = 20
/** The most new posts one check adds; the rest wait for the next check. */
export const MAX_NEW_PER_CHECK = 50
/** The posts a feed keeps, newest first, besides those its last answer still listed. */
export const KEPT_PER_FEED = 200
/** The most new posts the Feed page lists. */
export const MAX_LISTED_ITEMS = 300

export interface FeedRow {
  id: string
  userId: number
  url: string
  siteUrl: string | null
  title: string
  etag: string | null
  lastModified: string | null
  checkedAt: Date | null
  nextCheckAt: Date
  failures: number
  problem: FeedProblem | null
  stoppedAt: Date | null
  createdAt: Date
}

export interface FeedItemRow {
  id: string
  feedId: string
  feedTitle: string
  title: string
  url: string | null
  author: string
  summary: string
  publishedAt: Date | null
}

/** A feed to follow, as its first fetch read it. */
export interface NewFeed {
  url: string
  siteUrl: string | null
  title: string
  etag: string | null
  lastModified: string | null
}

/** A feed the reader follows, with how many of its posts are new. */
export type FeedWithCount = FeedRow & { newCount: number }

export type AddFeedResult = FeedWithCount | { exists: string } | 'quota'

/** A feed's columns, for each query that answers whole feeds. */
export const FEED_COLUMNS = (db: Db) =>
  db`id, user_id, url, site_url, title, etag, last_modified, checked_at, next_check_at, failures, problem, stopped_at,
    created_at`

/** A feed's row as Postgres answers it. */
export interface RawFeed {
  id: string
  user_id: string | number
  url: string
  site_url: string | null
  title: string
  etag: string | null
  last_modified: string | null
  checked_at: Date | null
  next_check_at: Date
  failures: number
  problem: FeedProblem | null
  stopped_at: Date | null
  created_at: Date
}

export const toFeedRow = (row: RawFeed): FeedRow => ({
  id: row.id,
  userId: Number(row.user_id),
  url: row.url,
  siteUrl: row.site_url,
  title: row.title,
  etag: row.etag,
  lastModified: row.last_modified,
  checkedAt: row.checked_at,
  nextCheckAt: row.next_check_at,
  failures: row.failures,
  problem: row.problem,
  stoppedAt: row.stopped_at,
  createdAt: row.created_at,
})

/** Entries newest first by date; undated ones keep the feed's own order, after the dated. */
function newestFirst(entries: readonly FeedEntry[]): FeedEntry[] {
  return entries
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => {
      const at = (x: FeedEntry) => x.publishedAt?.getTime() ?? Number.NEGATIVE_INFINITY
      return at(b.entry) - at(a.entry) || a.i - b.i
    })
    .map(({ entry }) => entry)
}

/** One copy of each guid, the first the feed lists. */
function unique(entries: readonly FeedEntry[]): FeedEntry[] {
  const seen = new Set<string>()
  return entries.filter((entry) => !seen.has(entry.guid) && seen.add(entry.guid))
}

/**
 * Stores a feed's posts that it doesn't have yet. A first fetch keeps its newest 20 as new and the rest as
 * dismissed, so a check never shows a feed's back catalogue; later checks add at most the newest 50 new posts and leave
 * the rest for the next. Posts found together are a microsecond apart in `found_at`, newest first, so they list in
 * that order even without dates. A post already kept is never changed, so one saved or dismissed never comes back. The feed
 * then keeps its newest 200 posts, and any its answer still lists, which would otherwise come back as new.
 * Answers how many new posts were added.
 */
export async function storeItems(
  db: Db,
  feedId: string,
  userId: number,
  entries: readonly FeedEntry[],
  { first }: { first: boolean },
): Promise<number> {
  const listed = unique(entries)
  const guids = listed.map((entry) => entry.guid)
  const known = new Set(
    (await db<{ guid: string }[]>`select guid from feed_items where feed_id = ${feedId} and guid = any(${guids})`).map(
      (row) => row.guid,
    ),
  )
  const unseen = newestFirst(listed.filter((entry) => !known.has(entry.guid)))
  const fresh = unseen.slice(0, first ? FIRST_NEW : MAX_NEW_PER_CHECK)
  const rows = [
    ...fresh.map((entry) => ({ entry, state: 'new' })),
    ...(first ? unseen.slice(FIRST_NEW).map((entry) => ({ entry, state: 'dismissed' })) : []),
  ]
  let added = 0
  if (rows.length) {
    const inserted = await db<{ state: string }[]>`
      insert into feed_items (feed_id, user_id, guid, url, title, author, summary, published_at, state, found_at)
      select ${feedId}, ${userId}, guid, url, title, author, summary, published_at, state,
        now() - n * interval '1 microsecond'
      from unnest(
        ${rows.map((row) => row.entry.guid)}::text[], ${rows.map((row) => row.entry.url)}::text[],
        ${rows.map((row) => row.entry.title)}::text[], ${rows.map((row) => row.entry.author)}::text[],
        ${rows.map((row) => row.entry.summary)}::text[],
        ${rows.map((row) => row.entry.publishedAt?.toISOString() ?? null)}::timestamptz[],
        ${rows.map((row) => row.state)}::text[]
      ) with ordinality as t(guid, url, title, author, summary, published_at, state, n)
      on conflict (feed_id, guid) do nothing
      returning state`
    added = inserted.filter((row) => row.state === 'new').length
  }
  await db`
    delete from feed_items
    where feed_id = ${feedId} and guid <> all(${guids})
      and id not in (
        select id from feed_items where feed_id = ${feedId}
        order by found_at desc, published_at desc nulls last limit ${KEPT_PER_FEED})`
  return added
}

/**
 * Follows a feed and stores its first posts, in one transaction with the reader's row locked, so two follows can't
 * both pass the cap. Answers the feed, the one already followed at that address, or 'quota' past 50. A feed Folio
 * stopped checking is restarted instead, as read now, with its new posts.
 */
export function addFeed(
  pool: Pool,
  userId: number,
  feed: NewFeed,
  entries: readonly FeedEntry[],
): Promise<AddFeedResult> {
  return pool.begin(async (tx): Promise<AddFeedResult> => {
    await tx`select id from users where id = ${userId} for update`
    const [existing] = await tx<{ id: string; stopped: boolean }[]>`
      select id, stopped_at is not null as stopped from feeds where user_id = ${userId} and url = ${feed.url}`
    if (existing && !existing.stopped) return { exists: existing.id }
    if (existing) {
      const [restarted] = await tx<RawFeed[]>`
        update feeds set site_url = ${feed.siteUrl}, title = ${feed.title}, etag = ${feed.etag},
          last_modified = ${feed.lastModified}, checked_at = now(), next_check_at = now() + interval '1 hour',
          failures = 0, problem = null, stopped_at = null
        where id = ${existing.id}
        returning ${FEED_COLUMNS(tx)}`
      const row = toFeedRow(restarted as RawFeed)
      return { ...row, newCount: await storeItems(tx, row.id, userId, entries, { first: false }) }
    }
    const [count] = await tx<{ n: string }[]>`select count(*) as n from feeds where user_id = ${userId}`
    if (Number(count?.n ?? 0) >= MAX_FEEDS) return 'quota'
    const [row] = await tx<RawFeed[]>`
      insert into feeds (user_id, url, site_url, title, etag, last_modified, checked_at, next_check_at)
      values (${userId}, ${feed.url}, ${feed.siteUrl}, ${feed.title}, ${feed.etag}, ${feed.lastModified}, now(),
        now() + interval '1 hour')
      returning ${FEED_COLUMNS(tx)}`
    const added = toFeedRow(row as RawFeed)
    return { ...added, newCount: await storeItems(tx, added.id, userId, entries, { first: true }) }
  }) as Promise<AddFeedResult>
}

/** The reader's feed at exactly this address that Folio still checks, or null. */
export async function findFeedId(db: Db, userId: number, url: string): Promise<string | null> {
  const [row] = await db<{ id: string }[]>`
    select id from feeds where user_id = ${userId} and url = ${url} and stopped_at is null`
  return row?.id ?? null
}

/** Unfollows: deletes the reader's feed and its posts. False when it isn't theirs. */
export async function removeFeed(db: Db, userId: number, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const rows = await db`delete from feeds where id = ${id} and user_id = ${userId}`
  return rows.count > 0
}

/** The reader's feeds by title, each with how many of its posts are new. */
export async function listFeeds(db: Db, userId: number): Promise<FeedWithCount[]> {
  const rows = await db<(RawFeed & { new_count: number })[]>`
    select ${FEED_COLUMNS(db)},
      (select count(*)::int from feed_items i where i.feed_id = f.id and i.state = 'new') as new_count
    from feeds f where user_id = ${userId}
    order by lower(title), created_at, id`
  return rows.map((row) => ({ ...toFeedRow(row), newCount: row.new_count }))
}

/** The reader's new posts, newest found first, then newest published, at most 300. */
export async function listNewItems(db: Db, userId: number): Promise<FeedItemRow[]> {
  const rows = await db<
    {
      id: string
      feed_id: string
      feed_title: string
      title: string
      url: string | null
      author: string
      summary: string
      published_at: Date | null
    }[]
  >`
    select i.id, i.feed_id, f.title as feed_title, i.title, i.url, i.author, i.summary, i.published_at
    from feed_items i join feeds f on f.id = i.feed_id
    where i.user_id = ${userId} and i.state = 'new'
    order by i.found_at desc, i.published_at desc nulls last, i.id
    limit ${MAX_LISTED_ITEMS}`
  return rows.map((row) => ({
    id: row.id,
    feedId: row.feed_id,
    feedTitle: row.feed_title,
    title: row.title,
    url: row.url,
    author: row.author,
    summary: row.summary,
    publishedAt: row.published_at,
  }))
}

/**
 * Marks one of the reader's posts saved, linked to the article it became, or dismissed. False when the post isn't
 * theirs, or the article isn't one of their books.
 */
export async function setItemState(
  db: Db,
  userId: number,
  id: string,
  state: FeedItemState,
  articleId: string | null = null,
): Promise<boolean> {
  if (!isUuid(id) || (articleId !== null && !isUuid(articleId))) return false
  const rows = await db`
    update feed_items set state = ${state}, article_id = ${articleId}
    where id = ${id} and user_id = ${userId}
      and (${articleId}::uuid is null
        or exists (select 1 from user_books b where b.id = ${articleId}::uuid and b.user_id = ${userId}))`
  return rows.count > 0
}

/**
 * Dismisses the reader's new posts, of one feed or of all, found by `listedAt`: the time the page listed them, so a
 * post a check found since, which the reader hasn't seen, stays new. Answers how many.
 */
export async function dismissAll(
  db: Db,
  userId: number,
  listedAt: Date,
  feedId: string | null = null,
): Promise<number> {
  if (feedId !== null && !isUuid(feedId)) return 0
  const rows = await db`
    update feed_items set state = 'dismissed'
    where user_id = ${userId} and state = 'new' and found_at <= ${listedAt}
      and (${feedId}::uuid is null or feed_id = ${feedId}::uuid)`
  return rows.count
}
