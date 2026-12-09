import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import type { FeedEntry } from '~/server/feeds/parse'
import {
  addFeed,
  dismissAll,
  findFeedId,
  listFeeds,
  listNewItems,
  removeFeed,
  setItemState,
  storeItems,
} from '~/server/feeds/store'
import { MAX_FEEDS } from '~/shared/feeds/contract'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(() => closeDb())

let users = 0
const reader = async () => (await testUser(getDb(), `feeder-${++users}`, null)).id

const HOUR = 3_600_000
const base = Date.parse('2026-12-01T00:00:00Z')
/** Post n of a feed, published n hours after the base, so a higher n is newer. */
const entry = (n: number, more: Partial<FeedEntry> = {}): FeedEntry => ({
  guid: `post-${n}`,
  url: `https://blog.example.com/${n}`,
  title: `Post ${n}`,
  author: 'Ann',
  summary: `About ${n}`,
  publishedAt: new Date(base + n * HOUR),
  ...more,
})
/** Posts from..to, newest first, as feeds list them. */
const posts = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => entry(to - i))

const FEED = {
  url: 'https://blog.example.com/feed.xml',
  siteUrl: 'https://blog.example.com/',
  title: 'Blog',
  etag: null,
  lastModified: null,
}

async function follow(userId: number, entries: FeedEntry[] = posts(1, 3), url = FEED.url) {
  const added = await addFeed(getDb(), userId, { ...FEED, url }, entries)
  if (typeof added === 'string' || 'exists' in added) throw new Error(`not added: ${JSON.stringify(added)}`)
  return added
}

const states = (feedId: string) =>
  raw<{ guid: string; state: string }[]>`select guid, state from feed_items where feed_id = ${feedId} order by guid`
/** The numbers of the feed's kept posts, read from their `post-n` guids. */
const postNumbers = async (feedId: string) => (await states(feedId)).map((row) => Number(row.guid.slice(5)))

async function article(userId: number): Promise<string> {
  const [row] = await raw<[{ id: string }]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, article_url)
    values (${userId}, 'Saved post', 'Ann', 'en', 'ready', 1, now(), 'https://blog.example.com/1')
    returning id`
  return row.id
}

describe('addFeed', () => {
  it('stores the feed, checked now, and its posts as new', async () => {
    const userId = await reader()
    const feed = await follow(userId)
    expect(feed).toMatchObject({ url: FEED.url, title: 'Blog', siteUrl: FEED.siteUrl, failures: 0, problem: null })
    expect(feed.checkedAt).toBeInstanceOf(Date)
    expect(feed.nextCheckAt.getTime() - (feed.checkedAt as Date).getTime()).toBe(HOUR)
    expect(await states(feed.id)).toEqual([
      { guid: 'post-1', state: 'new' },
      { guid: 'post-2', state: 'new' },
      { guid: 'post-3', state: 'new' },
    ])
    expect(await findFeedId(getDb(), userId, FEED.url)).toBe(feed.id)
    expect(await findFeedId(getDb(), userId, 'https://elsewhere.example.com/')).toBeNull()
  })

  it('shows the newest 20 of a first fetch, and keeps the older posts dismissed so later checks don’t bring them back', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 30))
    const kept = await states(feed.id)
    expect(kept).toHaveLength(30)
    const fresh = kept.filter((row) => row.state === 'new').map((row) => Number(row.guid.slice(5)))
    expect(fresh.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 11))
    expect(await storeItems(getDb(), feed.id, userId, posts(1, 30), { first: false })).toBe(0)
  })

  it('answers the feed already followed at that address', async () => {
    const userId = await reader()
    const feed = await follow(userId)
    expect(await addFeed(getDb(), userId, FEED, [])).toEqual({ exists: feed.id })
    const other = await reader()
    expect(await addFeed(getDb(), other, FEED, [])).toMatchObject({ url: FEED.url })
  })

  it('restarts a stopped feed followed again, adding its new posts, and finds only feeds still checked', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 2))
    await raw`update feeds set stopped_at = now(), failures = 14, problem = 'unavailable', checked_at = null where id = ${feed.id}`
    expect(await findFeedId(getDb(), userId, FEED.url)).toBeNull()
    const again = await addFeed(getDb(), userId, { ...FEED, title: 'Blog, renamed', etag: '"v9"' }, posts(1, 4))
    expect(again).toMatchObject({
      id: feed.id,
      title: 'Blog, renamed',
      etag: '"v9"',
      failures: 0,
      problem: null,
      stoppedAt: null,
      newCount: 2,
    })
    expect((again as { checkedAt: Date | null }).checkedAt).toBeInstanceOf(Date)
    expect(await findFeedId(getDb(), userId, FEED.url)).toBe(feed.id)
  })

  it(`refuses a feed past the ${MAX_FEEDS}th`, async () => {
    const userId = await reader()
    for (let i = 0; i < MAX_FEEDS; i++) await follow(userId, [], `https://blog.example.com/feed-${i}.xml`)
    expect(await addFeed(getDb(), userId, FEED, [])).toBe('quota')
  })
})

describe('storeItems', () => {
  it('adds only the posts it hasn’t seen, at most the newest 50 a check', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 3))
    expect(await storeItems(getDb(), feed.id, userId, posts(1, 5), { first: false })).toBe(2)
    expect(await storeItems(getDb(), feed.id, userId, posts(1, 5), { first: false })).toBe(0)
    expect(await storeItems(getDb(), feed.id, userId, posts(1, 65), { first: false })).toBe(50)
    const guids = await postNumbers(feed.id)
    expect(guids).toContain(65)
    expect(guids).toContain(16)
    expect(guids).not.toContain(15)
  })

  it('never brings back a dismissed or saved post', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 2))
    const items = await listNewItems(getDb(), userId)
    const [second, first] = items
    expect(await setItemState(getDb(), userId, (first as { id: string }).id, 'dismissed')).toBe(true)
    expect(await setItemState(getDb(), userId, (second as { id: string }).id, 'saved', await article(userId))).toBe(
      true,
    )
    await storeItems(getDb(), feed.id, userId, [entry(1, { title: 'Edited' }), entry(2)], { first: false })
    expect(await states(feed.id)).toEqual([
      { guid: 'post-1', state: 'dismissed' },
      { guid: 'post-2', state: 'saved' },
    ])
    expect(await listNewItems(getDb(), userId)).toEqual([])
  })

  it('keeps the newest 200 posts of a feed, but never one the feed still lists', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 1))
    for (let n = 2; n <= 260; n += 50) await storeItems(getDb(), feed.id, userId, posts(n, n + 49), { first: false })
    const guids = await postNumbers(feed.id)
    expect(guids).toHaveLength(200)
    expect(Math.min(...guids)).toBe(102)
    /** Post 102 is the oldest kept, so the next post would push it out, but the feed still lists it. */
    expect(await storeItems(getDb(), feed.id, userId, [entry(400), entry(102)], { first: false })).toBe(1)
    const after = await postNumbers(feed.id)
    expect(after).toHaveLength(201)
    expect(after).toContain(102)
    expect(await storeItems(getDb(), feed.id, userId, [entry(102)], { first: false })).toBe(0)
    await storeItems(getDb(), feed.id, userId, [entry(401)], { first: false })
    expect(await postNumbers(feed.id)).not.toContain(102)
  })
})

describe('the reader’s feeds and posts', () => {
  it('lists the feeds with their new counts, and the new posts newest first', async () => {
    const userId = await reader()
    const blog = await follow(userId, posts(1, 2))
    const news = await follow(
      userId,
      [entry(10, { guid: 'n', title: 'News post', publishedAt: null })],
      'https://news.example.com/rss',
    )
    await raw`update feed_items set found_at = now() - interval '1 day' where feed_id = ${blog.id}`
    await raw`update feeds set title = 'A news site' where id = ${news.id}`
    expect((await listFeeds(getDb(), userId)).map((feed) => [feed.title, feed.newCount])).toEqual([
      ['A news site', 1],
      ['Blog', 2],
    ])
    expect((await listNewItems(getDb(), userId)).map((item) => [item.title, item.feedTitle])).toEqual([
      ['News post', 'A news site'],
      ['Post 2', 'Blog'],
      ['Post 1', 'Blog'],
    ])
    expect(await listNewItems(getDb(), await reader())).toEqual([])
  })

  it('lists undated posts found together in the feed’s own order', async () => {
    const userId = await reader()
    const undated = posts(1, 12).map((post) => ({ ...post, publishedAt: null }))
    const feed = await follow(userId, [])
    await storeItems(getDb(), feed.id, userId, undated, { first: false })
    expect((await listNewItems(getDb(), userId)).map((item) => item.title)).toEqual(
      Array.from({ length: 12 }, (_, i) => `Post ${12 - i}`),
    )
  })

  it('lists at most 300 new posts', async () => {
    const userId = await reader()
    for (let i = 0; i < 4; i++) {
      const feed = await follow(userId, [], `https://blog.example.com/${i}.xml`)
      await storeItems(getDb(), feed.id, userId, posts(1, 50), { first: false })
      await storeItems(getDb(), feed.id, userId, posts(51, 100), { first: false })
    }
    expect(await listNewItems(getDb(), userId)).toHaveLength(300)
  })

  it('changes only the reader’s own posts, and links only their own article', async () => {
    const userId = await reader()
    const other = await reader()
    await follow(userId, posts(1, 1))
    const [item] = await listNewItems(getDb(), userId)
    const id = (item as { id: string }).id
    expect(await setItemState(getDb(), other, id, 'dismissed')).toBe(false)
    expect(await setItemState(getDb(), userId, id, 'saved', await article(other))).toBe(false)
    expect(await setItemState(getDb(), userId, '00000000-0000-4000-8000-000000000000', 'dismissed')).toBe(false)
    const mine = await article(userId)
    expect(await setItemState(getDb(), userId, id, 'saved', mine)).toBe(true)
    const [row] = await raw<
      [{ state: string; article_id: string }]
    >`select state, article_id from feed_items where id = ${id}`
    expect(row).toEqual({ state: 'saved', article_id: mine })
  })

  it('dismisses every new post, or one feed’s', async () => {
    const userId = await reader()
    const blog = await follow(userId, posts(1, 2))
    await follow(userId, posts(1, 3), 'https://news.example.com/rss')
    const listed = new Date(Date.now() + 60_000)
    expect(await dismissAll(getDb(), await reader(), listed, blog.id)).toBe(0)
    expect(await dismissAll(getDb(), userId, listed, blog.id)).toBe(2)
    expect(await listNewItems(getDb(), userId)).toHaveLength(3)
    expect(await dismissAll(getDb(), userId, listed)).toBe(3)
    expect(await listNewItems(getDb(), userId)).toEqual([])
  })

  it('dismisses only the posts found by the time the page listed them', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 2))
    const [{ now: listed }] = await raw<[{ now: Date }]>`select now()`
    await storeItems(getDb(), feed.id, userId, posts(1, 3), { first: false })
    expect(await dismissAll(getDb(), userId, listed)).toBe(2)
    expect((await listNewItems(getDb(), userId)).map((item) => item.title)).toEqual(['Post 3'])
  })

  it('removes only the reader’s own feed, with its posts', async () => {
    const userId = await reader()
    const feed = await follow(userId)
    expect(await removeFeed(getDb(), await reader(), feed.id)).toBe(false)
    expect(await removeFeed(getDb(), userId, feed.id)).toBe(true)
    expect(await removeFeed(getDb(), userId, feed.id)).toBe(false)
    expect(await states(feed.id)).toEqual([])
  })

  it('goes with the account, and a deleted article only unlinks its post', async () => {
    const userId = await reader()
    const feed = await follow(userId, posts(1, 1))
    const [item] = await listNewItems(getDb(), userId)
    const id = (item as { id: string }).id
    const saved = await article(userId)
    await setItemState(getDb(), userId, id, 'saved', saved)
    await raw`delete from user_books where id = ${saved}`
    expect(await raw`select state, article_id from feed_items where id = ${id}`).toEqual([
      { state: 'saved', article_id: null },
    ])
    await raw`delete from users where id = ${userId}`
    expect(await raw`select id from feeds where id = ${feed.id}`).toEqual([])
    expect(await raw`select id from feed_items where feed_id = ${feed.id}`).toEqual([])
  })
})
