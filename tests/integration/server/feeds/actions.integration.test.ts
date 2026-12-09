import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest'
import { resetPacing } from '~/server/articles/pacing'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { feedState, handleFeedFollow, handleFeedForm, handleFeedItems } from '~/server/feeds/actions'
import { listNewItems } from '~/server/feeds/store'
import { FEED_FOLLOW_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { MAX_FEEDS } from '~/shared/feeds/contract'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
const routes = new Map<string, Handler>()
let server: Server
let port = 0
let site = ''

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Slow Reads</title><link>https://slow.example.com/</link>
${Array.from({ length: 25 }, (_, i) => `<item><title>Post ${i + 1}</title><link>https://slow.example.com/${i + 1}</link><guid>p${i + 1}</guid><pubDate>${new Date(Date.UTC(2026, 11, 1, i)).toUTCString()}</pubDate></item>`).join('')}
</channel></rss>`
const PAGE = `<!doctype html><html lang="en"><head><title>Slow</title>
<link rel="alternate" type="application/rss+xml" href="/missing.xml">
<link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>Hi</body></html>`

beforeAll(async () => {
  server = createServer((req, res) => {
    const handler = routes.get(new URL(req.url ?? '/', 'http://x').pathname) ?? ((_q, r) => r.writeHead(404).end())
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  site = `http://127.0.0.1:${port}`
  getConfig().articleTestHosts.push(`127.0.0.1:${port}`)
})
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await closeDb()
})
beforeEach(() => {
  resetPacing()
  routes.clear()
  routes.set('/feed.xml', (_req, res) =>
    res.writeHead(200, { 'content-type': 'application/rss+xml', etag: '"v1"' }).end(RSS),
  )
  routes.set('/', (_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE))
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
let users = 0

async function signedIn() {
  const user = await testUser(getDb(), `follower-${++users}`, null)
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { userId: user.id, cookie: `${cookieName}=${token}` }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })
const follow = (cookie: string | null, url: unknown) => handleFeedFollow(post('/account/feed/follow', cookie, { url }))
const items = (cookie: string | null, body: unknown) => handleFeedItems(post('/account/feed/items', cookie, body))
const form = (cookie: string, fields: Record<string, string>) =>
  handleFeedForm(
    new Request(`${origin}/account/feed`, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    }),
  )

const events = (userId: number) =>
  raw<{ event: string }[]>`select event from audit_events where user_id = ${userId} order by at, id`.then((rows) =>
    rows.map((row) => row.event),
  )

describe('POST /account/feed/follow', () => {
  it('follows a feed by its address, keeping its newest 20 posts and its validators', async () => {
    const { userId, cookie } = await signedIn()
    const response = await follow(cookie, `${site}/feed.xml`)
    expect(response.status).toBe(201)
    const { feed } = (await response.json()) as { feed: Record<string, unknown> }
    expect(feed).toMatchObject({
      title: 'Slow Reads',
      url: `${site}/feed.xml`,
      siteUrl: 'https://slow.example.com/',
      problem: null,
      stopped: false,
      newCount: 20,
    })
    expect(typeof feed.checkedAt).toBe('string')
    expect((await listNewItems(getDb(), userId))[0]?.title).toBe('Post 25')
    expect(await raw`select etag from feeds where user_id = ${userId}`).toEqual([{ etag: '"v1"' }])
    expect(await events(userId)).toEqual(['feed.followed'])
  })

  it('follows the feed a page links to, trying each link in turn, at its final address', async () => {
    const { cookie } = await signedIn()
    routes.set('/old-feed', (_req, res) => res.writeHead(301, { location: '/feed.xml' }).end())
    routes.set('/', (_req, res) =>
      res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE.replace('/feed.xml', '/old-feed')),
    )
    const response = await follow(cookie, `${site}/`)
    expect(response.status).toBe(201)
    expect(((await response.json()) as { feed: { url: string } }).feed.url).toBe(`${site}/feed.xml`)
  })

  it('says when neither the page nor its links is a feed', async () => {
    const { cookie } = await signedIn()
    routes.set('/plain', (_req, res) =>
      res.writeHead(200, { 'content-type': 'text/html' }).end('<html><p>No feed</p></html>'),
    )
    routes.set('/broken.xml', (_req, res) =>
      res.writeHead(200, { 'content-type': 'application/xml' }).end('<rss><oops'),
    )
    routes.set('/doc.pdf', (_req, res) => res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF'))
    for (const path of ['/plain', '/broken.xml', '/doc.pdf']) {
      const response = await follow(cookie, `${site}${path}`)
      expect(response.status, path).toBe(422)
      expect(await response.json(), path).toEqual({ error: 'no_feed' })
    }
  })

  it('answers the fetch problems as articles do', async () => {
    const { cookie } = await signedIn()
    const response = await follow(cookie, `${site}/nothing-here`)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'page_not_found' })
  })

  it('says a server that answers 304 unasked is unavailable, and skips a linked feed that does', async () => {
    const { cookie } = await signedIn()
    routes.set('/stale', (_req, res) => res.writeHead(304).end())
    const response = await follow(cookie, `${site}/stale`)
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unavailable' })
    routes.set('/', (_req, res) =>
      res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE.replace('/missing.xml', '/stale')),
    )
    expect((await follow(cookie, `${site}/`)).status).toBe(201)
  })

  it('refuses a bad address, and a private one, before fetching', async () => {
    const { cookie } = await signedIn()
    const bad = await follow(cookie, 'ftp://example.com/feed')
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: 'invalid', reason: 'scheme' })
    const inside = await follow(cookie, 'http://10.0.0.8/feed.xml')
    expect(inside.status).toBe(400)
    expect(await inside.json()).toEqual({ error: 'invalid', reason: 'private_host' })
    expect((await follow(cookie, 42)).status).toBe(400)
  })

  it('refuses a feed whose page links somewhere private', async () => {
    const { cookie } = await signedIn()
    routes.set('/', (_req, res) =>
      res
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          '<html><head><link rel="alternate" type="application/rss+xml" href="http://169.254.169.254/feed"></head></html>',
        ),
    )
    const response = await follow(cookie, `${site}/`)
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: 'no_feed' })
  })

  it('answers the feed already followed, by the address given or the one it ends at', async () => {
    const { cookie } = await signedIn()
    const first = (await (await follow(cookie, `${site}/feed.xml`)).json()) as { feed: { id: string } }
    const again = await follow(cookie, `${site}/feed.xml`)
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'exists', id: first.feed.id })
    const viaPage = await follow(cookie, `${site}/`)
    expect(viaPage.status).toBe(409)
    expect(await viaPage.json()).toEqual({ error: 'exists', id: first.feed.id })
  })

  it('follows a stopped feed again, restarting it', async () => {
    const { userId, cookie } = await signedIn()
    const { feed } = (await (await follow(cookie, `${site}/feed.xml`)).json()) as { feed: { id: string } }
    await raw`update feeds set stopped_at = now(), failures = 14, problem = 'unavailable' where id = ${feed.id}`
    const again = await follow(cookie, `${site}/feed.xml`)
    expect(again.status).toBe(201)
    expect(((await again.json()) as { feed: unknown }).feed).toMatchObject({
      id: feed.id,
      stopped: false,
      problem: null,
    })
    expect(await raw`select count(*)::int as n from feeds where user_id = ${userId}`).toEqual([{ n: 1 }])
  })

  it(`refuses a feed past the ${MAX_FEEDS}th`, async () => {
    const { userId, cookie } = await signedIn()
    await raw`
      insert into feeds (user_id, url, title)
      select ${userId}, 'https://blog.example.com/' || n, 'Blog' from generate_series(1, ${MAX_FEEDS}) n`
    const response = await follow(cookie, `${site}/feed.xml`)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'quota', max: MAX_FEEDS })
  })

  it(`allows ${FEED_FOLLOW_LIMIT.max} follows an hour`, async () => {
    const { userId, cookie } = await signedIn()
    await raw`
      insert into audit_events (user_id, event, detail)
      select ${userId}, 'feed.followed', '{}' from generate_series(1, ${FEED_FOLLOW_LIMIT.max})`
    const response = await follow(cookie, `${site}/feed.xml`)
    expect(response.status).toBe(429)
    expect((await response.json()) as { error: string }).toMatchObject({ error: 'limited' })
  })

  it('needs a session', async () => {
    expect((await follow(null, `${site}/feed.xml`)).status).toBe(401)
  })
})

describe('POST /account/feed/items', () => {
  async function withPosts() {
    const reader = await signedIn()
    await follow(reader.cookie, `${site}/feed.xml`)
    const posts = await listNewItems(getDb(), reader.userId)
    return { ...reader, posts }
  }

  async function article(userId: number): Promise<string> {
    const [row] = await raw<[{ id: string }]>`
      insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, article_url)
      values (${userId}, 'Post 25', 'Ann', 'en', 'ready', 1, now(), 'https://slow.example.com/25')
      returning id`
    return row.id
  }

  it('marks a post saved with its article, or dismissed', async () => {
    const { userId, cookie, posts } = await withPosts()
    const [newest, next] = posts.map((post) => ({ id: post.id })) as [{ id: string }, { id: string }]
    const saved = await article(userId)
    const response = await items(cookie, { id: newest.id, state: 'saved', article: saved })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect((await items(cookie, { id: next.id, state: 'dismissed' })).status).toBe(200)
    expect(
      await raw`select state, article_id from feed_items where id = any(${[newest.id, next.id]}) order by state`,
    ).toEqual([
      { state: 'dismissed', article_id: null },
      { state: 'saved', article_id: saved },
    ])
  })

  it('refuses someone else’s post, or an article that isn’t the reader’s', async () => {
    const { posts } = await withPosts()
    const other = await signedIn()
    const id = (posts[0] as { id: string }).id
    const theirs = await items(other.cookie, { id, state: 'dismissed' })
    expect(theirs.status).toBe(404)
    expect(await theirs.json()).toEqual({ error: 'not_found' })
    const mine = await withPosts()
    const stolen = await items(mine.cookie, {
      id: (mine.posts[0] as { id: string }).id,
      state: 'saved',
      article: await article(other.userId),
    })
    expect(stolen.status).toBe(404)
  })

  it('dismisses every new post, or one feed’s', async () => {
    const { userId, cookie } = await withPosts()
    const [feed] = await raw<[{ id: string }]>`select id from feeds where user_id = ${userId}`
    const before = new Date(Date.now() + 60_000).toISOString()
    const one = await items(cookie, { dismiss: 'all', before, feed: feed.id })
    expect(await one.json()).toEqual({ dismissed: 20 })
    expect(await (await items(cookie, { dismiss: 'all', before })).json()).toEqual({ dismissed: 0 })
  })

  it('refuses a body of any other shape', async () => {
    const { cookie, posts } = await withPosts()
    const id = (posts[0] as { id: string }).id
    for (const body of [
      { id, state: 'new' },
      { id, state: 'saved', article: 'nope' },
      { id: 'nope', state: 'dismissed' },
      { dismiss: 'some', before: new Date().toISOString() },
      { dismiss: 'all' },
      { dismiss: 'all', before: 'yesterday' },
      { dismiss: 'all', before: new Date().toISOString(), feed: 'nope' },
      { id, state: 'dismissed', extra: 1 },
    ])
      expect((await items(cookie, body)).status, JSON.stringify(body)).toBe(400)
  })
})

describe('POST /account/feed (unfollow)', () => {
  it('unfollows the reader’s feed, with its posts, and records it', async () => {
    const { userId, cookie } = await signedIn()
    const { feed } = (await (await follow(cookie, `${site}/feed.xml`)).json()) as { feed: { id: string } }
    const response = await form(cookie, { intent: 'unfollow', id: feed.id })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/account/feed?status=unfollowed')
    expect(await raw`select id from feeds where user_id = ${userId}`).toEqual([])
    expect(await events(userId)).toEqual(['feed.followed', 'feed.unfollowed'])
  })

  it('refuses someone else’s feed and a bad form', async () => {
    const owner = await signedIn()
    const { feed } = (await (await follow(owner.cookie, `${site}/feed.xml`)).json()) as { feed: { id: string } }
    const { cookie } = await signedIn()
    expect((await form(cookie, { intent: 'unfollow', id: feed.id })).headers.get('location')).toBe(
      '/account/feed?error=missing',
    )
    expect((await form(cookie, { intent: 'other', id: feed.id })).headers.get('location')).toBe(
      '/account/feed?error=invalid',
    )
    expect((await form(cookie, { intent: 'unfollow', id: 'x' })).headers.get('location')).toBe(
      '/account/feed?error=invalid',
    )
  })
})

describe('the Feed page’s state', () => {
  const get = (cookie: string | null) => new Request(`${origin}/account/feed`, { headers: cookie ? { cookie } : {} })

  it('answers the feeds, the new posts, and whether opening the page started a check', async () => {
    const { userId, cookie } = await signedIn()
    const { feed } = (await (await follow(cookie, `${site}/feed.xml`)).json()) as { feed: { id: string } }
    const first = await feedState(get(cookie))
    if (first.state !== 'ready') throw new Error(first.state)
    expect(first).toMatchObject({ max: MAX_FEEDS, checking: false, imageBytesUsed: 0, limits: getConfig().limits })
    expect(first.testHosts).toContain(new URL(site).host)
    expect(first.feeds).toEqual([expect.objectContaining({ id: feed.id, title: 'Slow Reads', newCount: 20 })])
    expect(first.items).toHaveLength(20)
    expect(Date.parse(first.listedAt)).toBeGreaterThan(Date.now() - 60_000)
    expect(first.items[0]).toEqual({
      id: expect.any(String),
      feedId: feed.id,
      feedTitle: 'Slow Reads',
      title: 'Post 25',
      url: 'https://slow.example.com/25',
      author: '',
      summary: '',
      publishedAt: '2026-12-02T00:00:00.000Z',
    })
    await raw`update feeds set checked_at = now() - interval '1 hour' where user_id = ${userId}`
    const second = await feedState(get(cookie))
    expect(second).toMatchObject({ state: 'ready', checking: true })
    /** The check runs in the background: wait for it to give its lease up. */
    await expect
      .poll(async () => (await raw`select 1 from feeds where user_id = ${userId} and polling_since is null`).length)
      .toBe(1)
  })

  it('answers signed out without a session', async () => {
    expect(await feedState(get(null))).toEqual({ state: 'signed_out' })
  })
})
