import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import type { WebFetchOptions } from '~/server/articles/web-fetch'
import { closeDb, getDb } from '~/server/db'
import { pollDueFeeds, pollFeed, pollReaderSoon } from '~/server/feeds/poll'
import { addFeed, listNewItems } from '~/server/feeds/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
const routes = new Map<string, Handler>()
const requests: { path: string; headers: IncomingMessage['headers'] }[] = []
let server: Server
let site = ''
let options: WebFetchOptions = {}

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    requests.push({ path, headers: req.headers })
    const handler = routes.get(path) ?? ((_q, r) => r.writeHead(404).end())
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  site = `http://127.0.0.1:${port}`
  options = { testHosts: [`127.0.0.1:${port}`] }
})
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await closeDb()
})
beforeEach(() => {
  requests.length = 0
  routes.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** An RSS feed of posts `from` to `to`, newest first. */
const rss = (from: number, to: number) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Slow Reads</title>${Array.from(
    { length: to - from + 1 },
    (_, i) =>
      `<item><title>Post ${to - i}</title><link>https://slow.example.com/${to - i}</link><guid>p${to - i}</guid></item>`,
  ).join('')}</channel></rss>`

function serve(path: string, body: string, headers: Record<string, string> = {}) {
  routes.set(path, (_req, res) => res.writeHead(200, { 'content-type': 'application/rss+xml', ...headers }).end(body))
}

let users = 0
/** A reader last seen `daysAgo` days ago. */
async function reader(daysAgo = 0): Promise<number> {
  const user = await testUser(getDb(), `poller-${++users}`, null)
  await createSession(getDb(), {
    tokenHash: hashToken(newSessionToken()),
    userId: user.id,
    ip: null,
    userAgent: 'test',
  })
  await raw`update sessions set last_seen_at = now() - ${`${daysAgo} days`}::interval where user_id = ${user.id}`
  return user.id
}

/** A feed at `path` that `userId` follows, first read with posts 1–3, and due for a check. */
async function followed(
  userId: number,
  path = '/feed.xml',
  validators = { etag: '"v1"', lastModified: 'Tue, 01 Dec 2026 00:00:00 GMT' },
) {
  const posts = [3, 2, 1].map((n) => ({
    guid: `p${n}`,
    url: `https://slow.example.com/${n}`,
    title: `Post ${n}`,
    author: '',
    summary: '',
    publishedAt: null,
  }))
  const feed = await addFeed(
    getDb(),
    userId,
    { url: `${site}${path}`, siteUrl: null, title: 'Slow Reads', ...validators },
    posts,
  )
  if (typeof feed === 'string' || 'exists' in feed) throw new Error('not added')
  await raw`update feeds set next_check_at = now() - interval '1 minute' where id = ${feed.id}`
  return feed
}

const row = async (id: string) =>
  (
    await raw<
      {
        etag: string | null
        failures: number
        problem: string | null
        stopped: boolean
        polling: boolean
        hours_to_next: number
        checked_recently: boolean
      }[]
    >`
    select etag, failures, problem, stopped_at is not null as stopped, polling_since is not null as polling,
      round(extract(epoch from next_check_at - now()) / 3600)::int as hours_to_next,
      checked_at > now() - interval '1 minute' as checked_recently
    from feeds where id = ${id}`
  )[0]

describe('pollFeed', () => {
  it('adds the new posts once, with the new validators, and checks again in an hour', async () => {
    const userId = await reader()
    const feed = await followed(userId)
    serve('/feed.xml', rss(1, 5), { etag: '"v2"' })
    expect(await pollFeed(getDb(), feed, options)).toBe(2)
    expect((await listNewItems(getDb(), userId)).map((item) => item.title).slice(0, 2)).toEqual(['Post 5', 'Post 4'])
    expect(await row(feed.id)).toMatchObject({
      etag: '"v2"',
      failures: 0,
      problem: null,
      hours_to_next: 1,
      checked_recently: true,
    })
    expect(await pollFeed(getDb(), feed, options)).toBe(0)
    expect(await listNewItems(getDb(), userId)).toHaveLength(5)
  })

  it('sends the validators, and on a 304 only moves the times', async () => {
    const userId = await reader()
    const feed = await followed(userId)
    await raw`update feeds set checked_at = now() - interval '2 hours' where id = ${feed.id}`
    routes.set('/feed.xml', (_req, res) => res.writeHead(304).end())
    expect(await pollFeed(getDb(), feed, options)).toBe(0)
    expect(requests[0]?.headers['if-none-match']).toBe('"v1"')
    expect(requests[0]?.headers['if-modified-since']).toBe('Tue, 01 Dec 2026 00:00:00 GMT')
    expect(await row(feed.id)).toMatchObject({ etag: '"v1"', hours_to_next: 1, checked_recently: true })
    expect(await listNewItems(getDb(), userId)).toHaveLength(3)
  })

  it('takes at most the newest 50 new posts a check', async () => {
    const userId = await reader()
    const feed = await followed(userId)
    serve('/feed.xml', rss(1, 65))
    expect(await pollFeed(getDb(), feed, options)).toBe(50)
    expect(await pollFeed(getDb(), feed, options)).toBe(12)
  })

  it('backs off a failing feed, doubling up to a day, and stops it after 14 failures in a row', async () => {
    const userId = await reader()
    const feed = await followed(userId)
    routes.set('/feed.xml', (_req, res) => res.writeHead(500).end())
    await pollFeed(getDb(), feed, options)
    expect(await row(feed.id)).toMatchObject({ failures: 1, problem: 'unavailable', hours_to_next: 2, stopped: false })
    await pollFeed(getDb(), feed, options)
    expect(await row(feed.id)).toMatchObject({ failures: 2, hours_to_next: 4 })
    await raw`update feeds set failures = 12 where id = ${feed.id}`
    await pollFeed(getDb(), feed, options)
    expect(await row(feed.id)).toMatchObject({ failures: 13, hours_to_next: 24, stopped: false })
    await pollFeed(getDb(), feed, options)
    expect(await row(feed.id)).toMatchObject({ failures: 14, stopped: true })
  })

  it('stops a feed that is gone (410) at once, and says when one no longer reads', async () => {
    const userId = await reader()
    const gone = await followed(userId)
    routes.set('/feed.xml', (_req, res) => res.writeHead(410).end())
    await pollFeed(getDb(), gone, options)
    expect(await row(gone.id)).toMatchObject({ failures: 1, problem: 'page_not_found', stopped: true })
    const broken = await followed(userId, '/broken.xml')
    serve('/broken.xml', '<html><p>Moved</p></html>', { 'content-type': 'text/html' })
    await pollFeed(getDb(), broken, options)
    expect(await row(broken.id)).toMatchObject({ failures: 1, problem: 'unreadable', stopped: false })
  })

  it('clears the problem once the feed reads again', async () => {
    const userId = await reader()
    const feed = await followed(userId)
    await raw`update feeds set failures = 3, problem = 'refused' where id = ${feed.id}`
    serve('/feed.xml', rss(1, 3))
    await pollFeed(getDb(), feed, options)
    expect(await row(feed.id)).toMatchObject({ failures: 0, problem: null })
  })
})

describe('pollDueFeeds', () => {
  it('polls the due feeds of readers seen in the last 30 days, and clears their leases', async () => {
    const active = await reader(1)
    const away = await reader(31)
    const due = await followed(active, '/a.xml')
    const notDue = await followed(active, '/b.xml')
    const awayFeed = await followed(away, '/c.xml')
    const stopped = await followed(active, '/d.xml')
    await raw`update feeds set next_check_at = now() + interval '1 hour' where id = ${notDue.id}`
    await raw`update feeds set stopped_at = now() where id = ${stopped.id}`
    for (const path of ['/a.xml', '/b.xml', '/c.xml', '/d.xml']) serve(path, rss(1, 4))
    expect(await pollDueFeeds(getDb(), options)).toBe(1)
    expect(requests.map((request) => request.path)).toEqual(['/a.xml'])
    expect(await row(due.id)).toMatchObject({ polling: false, hours_to_next: 1 })
    expect(await raw`select count(*)::int as n from feed_items where feed_id = ${awayFeed.id}`).toEqual([{ n: 3 }])
  })

  it('skips a feed another process holds, and takes one whose lease ran out', async () => {
    const userId = await reader()
    const held = await followed(userId, '/held.xml')
    const abandoned = await followed(userId, '/abandoned.xml')
    await raw`update feeds set polling_since = now() - interval '1 minute' where id = ${held.id}`
    await raw`update feeds set polling_since = now() - interval '11 minutes' where id = ${abandoned.id}`
    serve('/held.xml', rss(1, 4))
    serve('/abandoned.xml', rss(1, 4))
    expect(await pollDueFeeds(getDb(), options)).toBe(1)
    expect(requests.map((request) => request.path)).toEqual(['/abandoned.xml'])
  })

  it('polls each feed once when two processes poll at the same time', async () => {
    const userId = await reader()
    const paths = Array.from({ length: 6 }, (_, i) => `/f${i}.xml`)
    for (const path of paths) {
      await followed(userId, path)
      serve(path, rss(1, 4))
    }
    const [first, second] = await Promise.all([pollDueFeeds(getDb(), options), pollDueFeeds(getDb(), options)])
    expect((first ?? 0) + (second ?? 0)).toBe(6)
    expect(requests.map((request) => request.path).sort()).toEqual([...paths].sort())
  })

  it('takes at most 25 feeds a run', async () => {
    const userId = await reader()
    for (let i = 0; i < 27; i++) {
      await followed(userId, `/many${i}.xml`)
      serve(`/many${i}.xml`, rss(1, 3))
    }
    expect(await pollDueFeeds(getDb(), options)).toBe(25)
    expect(await pollDueFeeds(getDb(), options)).toBe(2)
  })

  it('records a check that throws as failed, so the feed backs off, and keeps going', async () => {
    const userId = await reader()
    const bad = await followed(userId, '/bad.xml')
    await followed(userId, '/good.xml')
    serve('/good.xml', rss(1, 4))
    serve('/bad.xml', rss(1, 4))
    /** DDL takes no parameters; the id is the test's own uuid. */
    await raw.unsafe(
      `alter table feed_items add constraint test_no_p4 check (guid <> 'p4' or feed_id <> '${bad.id}'::uuid) not valid`,
    )
    try {
      expect(await pollDueFeeds(getDb(), options)).toBe(2)
    } finally {
      await raw`alter table feed_items drop constraint test_no_p4`
    }
    expect(await row(bad.id)).toMatchObject({ polling: false, failures: 1, problem: 'unreadable', hours_to_next: 2 })
    expect(await raw`select count(*)::int as n from feed_items where feed_id <> ${bad.id}`).toEqual([{ n: 4 }])
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('feed poll')
  })
})

describe('pollReaderSoon', () => {
  it('checks, in the background, the reader’s feeds not checked in the last 15 minutes', async () => {
    const userId = await reader(40)
    const stale = await followed(userId, '/stale.xml')
    const fresh = await followed(userId, '/fresh.xml')
    await raw`update feeds set checked_at = now() - interval '20 minutes', next_check_at = now() + interval '1 hour' where id = ${stale.id}`
    await raw`update feeds set checked_at = now() - interval '5 minutes' where id = ${fresh.id}`
    serve('/stale.xml', rss(1, 4))
    serve('/fresh.xml', rss(1, 4))
    const checking = await pollReaderSoon(userId, options)
    expect(checking).not.toBeNull()
    await checking
    expect(requests.map((request) => request.path)).toEqual(['/stale.xml'])
    expect(await pollReaderSoon(userId, options)).toBeNull()
  })

  it('leaves a failing feed alone until its backoff ends, so opening the page can’t stop it early', async () => {
    const userId = await reader()
    const failing = await followed(userId, '/failing.xml')
    await raw`
      update feeds set failures = 3, problem = 'unavailable', checked_at = now() - interval '1 hour',
        next_check_at = now() + interval '7 hours'
      where id = ${failing.id}`
    serve('/failing.xml', rss(1, 4))
    expect(await pollReaderSoon(userId, options)).toBeNull()
    await raw`update feeds set next_check_at = now() - interval '1 minute' where id = ${failing.id}`
    const checking = await pollReaderSoon(userId, options)
    await checking
    expect(requests.map((request) => request.path)).toEqual(['/failing.xml'])
  })

  it('answers null when there is nothing to check, and never throws', async () => {
    expect(await pollReaderSoon(await reader(), options)).toBeNull()
    const userId = await reader()
    await followed(userId)
    expect(await pollReaderSoon(userId, options, null as never)).toBeNull()
    expect(vi.mocked(console.error)).toHaveBeenCalled()
  })
})
