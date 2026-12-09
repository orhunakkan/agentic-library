import { describe, expect, it, vi } from 'vitest'
import { dismissAllItems, followFeed, setFeedItem } from '~/client/features/feeds/feed-client'
import type { FeedView } from '~/shared/feeds/contract'

const ID = '0b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c'
const ARTICLE = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const LISTED = '2026-12-09T12:00:00.000Z'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

function answering(response: Response | Error) {
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const sent = (fetchMock: ReturnType<typeof answering>) => {
  const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  return { path, body: JSON.parse(String(init.body)) as unknown }
}

const FEED: FeedView = {
  id: ID,
  title: 'Slow Reads',
  url: 'https://slow.example.com/feed.xml',
  siteUrl: 'https://slow.example.com/',
  checkedAt: '2026-12-09T10:00:00.000Z',
  problem: null,
  stopped: false,
  newCount: 20,
}

describe('followFeed', () => {
  it('posts the address and answers the feed followed', async () => {
    const fetchMock = answering(json(201, { feed: FEED }))
    expect(await followFeed('slow.example.com')).toEqual({ ok: true, feed: FEED })
    expect(sent(fetchMock)).toEqual({ path: '/account/feed/follow', body: { url: 'slow.example.com' } })
  })

  it('takes a feed never checked, without a site, with a problem', async () => {
    const odd = { ...FEED, siteUrl: null, checkedAt: null, problem: 'unavailable', stopped: true }
    answering(json(201, { feed: odd }))
    expect(await followFeed('x')).toEqual({ ok: true, feed: odd })
  })

  it('fails an answer without a whole feed', async () => {
    for (const feed of [null, 'feed', { ...FEED, id: 1 }, { ...FEED, newCount: '20' }, { ...FEED, stopped: 'no' }]) {
      answering(json(201, { feed }))
      expect(await followFeed('x'), JSON.stringify(feed)).toEqual({ ok: false, failure: { problem: 'failed' } })
    }
  })

  it('reads each refusal', async () => {
    const cases: [number, unknown, unknown][] = [
      [400, { error: 'invalid', reason: 'private_host' }, { problem: 'private_host' }],
      [400, { error: 'invalid', reason: 'odd' }, { problem: 'failed' }],
      [400, { error: 'invalid' }, { problem: 'failed' }],
      [409, { error: 'exists', id: ID }, { problem: 'exists', existingId: ID }],
      [409, { error: 'exists' }, { problem: 'exists' }],
      [409, { error: 'quota', max: 50 }, { problem: 'quota', max: 50 }],
      [409, { error: 'quota' }, { problem: 'quota' }],
      [
        429,
        { error: 'limited', retryAt: '2026-12-09T11:00:00.000Z' },
        { problem: 'limited', retryAt: '2026-12-09T11:00:00.000Z' },
      ],
      [429, { error: 'limited' }, { problem: 'limited', retryAt: null }],
      [422, { error: 'no_feed' }, { problem: 'no_feed' }],
      [404, { error: 'page_not_found' }, { problem: 'page_not_found' }],
      [503, { error: 'busy' }, { problem: 'busy' }],
      [401, { error: 'signed_out' }, { problem: 'signed_out' }],
      [500, { error: 'something else' }, { problem: 'failed' }],
    ]
    for (const [status, body, failure] of cases) {
      answering(json(status, body))
      expect(await followFeed('x'), JSON.stringify(body)).toEqual({ ok: false, failure })
    }
  })

  it('fails when the request never arrives, or the answer isn’t JSON', async () => {
    answering(new TypeError('offline'))
    expect(await followFeed('x')).toEqual({ ok: false, failure: { problem: 'failed' } })
    answering(new Response('<html>', { status: 502 }))
    expect(await followFeed('x')).toEqual({ ok: false, failure: { problem: 'failed' } })
  })
})

describe('setFeedItem', () => {
  it('marks a post saved with its article, or dismissed', async () => {
    const fetchMock = answering(json(200, { ok: true }))
    expect(await setFeedItem(ID, 'saved', ARTICLE)).toBe(true)
    expect(sent(fetchMock)).toEqual({ path: '/account/feed/items', body: { id: ID, state: 'saved', article: ARTICLE } })
    const dismissed = answering(json(200, { ok: true }))
    expect(await setFeedItem(ID, 'dismissed')).toBe(true)
    expect(sent(dismissed).body).toEqual({ id: ID, state: 'dismissed' })
  })

  it('answers false when the server refuses or can’t be reached', async () => {
    answering(json(404, { error: 'not_found' }))
    expect(await setFeedItem(ID, 'dismissed')).toBe(false)
    answering(new TypeError('offline'))
    expect(await setFeedItem(ID, 'dismissed')).toBe(false)
  })
})

describe('dismissAllItems', () => {
  it('dismisses every new post, or one feed’s, and answers how many', async () => {
    const all = answering(json(200, { dismissed: 7 }))
    expect(await dismissAllItems(LISTED)).toBe(7)
    expect(sent(all)).toEqual({ path: '/account/feed/items', body: { dismiss: 'all', before: LISTED } })
    const one = answering(json(200, { dismissed: 2 }))
    expect(await dismissAllItems(LISTED, ID)).toBe(2)
    expect(sent(one).body).toEqual({ dismiss: 'all', before: LISTED, feed: ID })
  })

  it('answers null when it failed', async () => {
    answering(json(400, { error: 'invalid' }))
    expect(await dismissAllItems(LISTED)).toBeNull()
    answering(json(200, { dismissed: 'many' }))
    expect(await dismissAllItems(LISTED)).toBeNull()
    answering(new TypeError('offline'))
    expect(await dismissAllItems(LISTED)).toBeNull()
  })
})
