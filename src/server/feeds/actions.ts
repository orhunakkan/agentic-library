import '@tanstack/react-start/server-only'
import { parseArticleUrl } from '../../shared/articles/article-url.ts'
import type { WebFetchProblem } from '../../shared/articles/contract.ts'
import {
  type FeedErrorCode,
  type FeedItemState,
  type FeedItemView,
  type FeedState,
  type FeedView,
  MAX_FEEDS,
} from '../../shared/feeds/contract.ts'
import { exactly, isObject, isOneOf, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { fetchOptions, PROBLEM_STATUSES } from '../articles/actions.ts'
import { enter } from '../articles/pacing.ts'
import { decodePage } from '../articles/page.ts'
import { type FeedFetchResult, fetchFeed, looksLikeHtml, type WebFetchOptions } from '../articles/web-fetch.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp, seeOther } from '../auth.ts'
import { imageBytesUsed } from '../book-images/store.ts'
import { getConfig } from '../config.ts'
import { takePace } from '../pace.ts'
import { take } from '../quota.ts'
import { signedInEndpoints, signedInForm, signedInRead } from '../signed-in.ts'
import { feedLinks } from './discover.ts'
import { type ParsedFeed, readFeed } from './parse.ts'
import { pollReaderSoon } from './poll.ts'
import {
  addFeed,
  dismissAll,
  type FeedItemRow,
  type FeedWithCount,
  findFeedId,
  listFeeds,
  listNewItems,
  removeFeed,
  setItemState,
} from './store.ts'

const BODY_BYTES = 4 * 1024

const feeds = signedInEndpoints<FeedErrorCode>({ maxBytes: BODY_BYTES })
const { fail } = feeds

export function toFeedView(feed: FeedWithCount): FeedView {
  return {
    id: feed.id,
    title: feed.title,
    url: feed.url,
    siteUrl: feed.siteUrl,
    checkedAt: feed.checkedAt?.toISOString() ?? null,
    problem: feed.problem,
    stopped: feed.stoppedAt !== null,
    newCount: feed.newCount,
  }
}

const toItemView = (item: FeedItemRow): FeedItemView => ({
  ...item,
  publishedAt: item.publishedAt?.toISOString() ?? null,
})

/**
 * The Feed page's data: the reader's feeds and new posts. Opening it also checks, in the background, the feeds not
 * checked in the last 15 minutes, so a reader back after a month away, whose feeds weren't polled, sees new posts
 * within a minute; `checking` tells the page to load again once.
 */
export function feedState(request: Request): Promise<FeedState> {
  return signedInRead(request, 'feed', async ({ session, db }): Promise<FeedState> => {
    const { limits, articleTestHosts } = getConfig()
    /** Read before the posts, so a post listed is always found by then. */
    const [{ now: listedAt }] = await db<[{ now: Date }]>`select now()`
    const [feedRows, items, used] = await Promise.all([
      listFeeds(db, session.userId),
      listNewItems(db, session.userId),
      imageBytesUsed(db, session.userId),
    ])
    const checking = (await pollReaderSoon(session.userId, fetchOptions(), db)) !== null
    return {
      state: 'ready',
      feeds: feedRows.map(toFeedView),
      items: items.map(toItemView),
      max: MAX_FEEDS,
      listedAt: listedAt.toISOString(),
      checking,
      imageBytesUsed: used,
      limits,
      testHosts: articleTestHosts,
    }
  })
}

const HTML_TYPE = /^\s*(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i

type Found = { ok: true; url: string; feed: ParsedFeed; etag: string | null; lastModified: string | null }
type Missed = { ok: false; problem: WebFetchProblem | 'no_feed' }
/** A feed's answer that came with a body: not a failure, nor a 304. */
type FeedBody = Extract<FeedFetchResult, { finalUrl: string }>

/** The feed in an answer that has a body, with its validators; null when the body doesn't read as a feed. */
function foundIn(fetched: FeedBody, options: WebFetchOptions): Found | null {
  const feed = readFeed(fetched.body, fetched.contentType, fetched.finalUrl, options)
  return feed && { ok: true, url: fetched.finalUrl, feed, etag: fetched.etag, lastModified: fetched.lastModified }
}

/**
 * Reads the feed at `address`, or, when it is a page, the first of the feeds it links to that reads. Every address
 * goes through the article guard, the links included. A page whose links all fail is `no_feed`.
 */
async function findFeed(address: string, options: WebFetchOptions): Promise<Found | Missed> {
  const fetched = await fetchFeed(address, options)
  if (!fetched.ok) return { ok: false, problem: fetched.problem === 'not_feed' ? 'no_feed' : fetched.problem }
  /** A 304 to a request that sent no validators has no body to read. */
  if (fetched.notModified) return { ok: false, problem: 'unavailable' }
  const found = foundIn(fetched, options)
  if (found) return found
  const html = HTML_TYPE.test(fetched.contentType ?? '') || (!fetched.contentType && looksLikeHtml(fetched.body))
  if (!html) return { ok: false, problem: 'no_feed' }
  for (const link of feedLinks(decodePage(fetched.body, fetched.contentType), fetched.finalUrl, options)) {
    const linked = await fetchFeed(link, options)
    const linkedFeed = linked.ok && !linked.notModified ? foundIn(linked, options) : null
    if (linkedFeed) return linkedFeed
  }
  return { ok: false, problem: 'no_feed' }
}

function parseFollow(value: unknown, options: WebFetchOptions) {
  if (!isObject(value) || !exactly(value, ['url']) || typeof value.url !== 'string') return null
  const address = parseArticleUrl(value.url, options)
  return address.ok ? address.url : fail(400, 'invalid', { reason: address.reason })
}

/**
 * Follows a feed by its own address or a page's that links to one: reads it, stores it at its final address with its
 * newest 20 posts, and answers its view. Paced as a page save is, and counted against the follows an hour.
 */
export function handleFeedFollow(request: Request, extra: WebFetchOptions = {}): Promise<Response> {
  const options = fetchOptions(extra)
  return feeds.post(
    request,
    { log: 'feed follow', parse: (value) => parseFollow(value, options) },
    async ({ session, db, input }) => {
      const { userId } = session
      const retryAt = await takePace(db, 'article-page', String(userId))
      if (retryAt) return fail(429, 'limited', { retryAt: retryAt.toISOString() })
      const followed = await findFeedId(db, userId, input.href)
      if (followed) return fail(409, 'exists', { id: followed })
      const taken = await take(db, userId, 'feed-follow', { ip: requestIp(request) })
      if (!taken.ok) return fail(429, 'limited', { retryAt: taken.retryAt.toISOString() })
      const release = enter('page')
      if (!release) {
        await taken.settle({ problem: 'busy' })
        return fail(503, 'busy')
      }
      const found = await findFeed(input.href, options).finally(release)
      if (!found.ok) {
        await taken.settle({ problem: found.problem })
        return found.problem === 'no_feed' ? fail(422, 'no_feed') : fail(PROBLEM_STATUSES[found.problem], found.problem)
      }
      const { url, feed, etag, lastModified } = found
      const added = await addFeed(
        db,
        userId,
        { url, siteUrl: feed.siteUrl, title: feed.title, etag, lastModified },
        feed.items,
      )
      if (added === 'quota') {
        await taken.settle({ problem: 'quota' })
        return fail(409, 'quota', { max: MAX_FEEDS })
      }
      if ('exists' in added) {
        await taken.settle({ problem: 'exists', id: added.exists })
        return fail(409, 'exists', { id: added.exists })
      }
      await taken.settle({ id: added.id })
      return noStoreJson(201, { feed: toFeedView(added) })
    },
  )
}

type ItemChange =
  | { id: string; state: FeedItemState; article: string | null }
  | { dismiss: 'all'; before: Date; feed: string | null }

const STATES: readonly FeedItemState[] = ['saved', 'dismissed']

/** An optional uuid field: absent is null, and anything but a uuid is undefined (refused). */
function optionalUuid(value: unknown): string | null | undefined {
  if (value === undefined) return null
  return typeof value === 'string' && isUuid(value) ? value : undefined
}

function parseItemChange(value: unknown): ItemChange | null {
  if (!isObject(value)) return null
  if ('dismiss' in value) {
    const feed = optionalUuid(value.feed)
    const before = typeof value.before === 'string' ? new Date(value.before) : null
    if (!only(value, ['dismiss', 'before', 'feed']) || value.dismiss !== 'all' || feed === undefined) return null
    return before && !Number.isNaN(before.getTime()) ? { dismiss: 'all', before, feed } : null
  }
  const article = optionalUuid(value.article)
  if (!only(value, ['id', 'state', 'article']) || typeof value.id !== 'string' || !isUuid(value.id)) return null
  if (!isOneOf(value.state, STATES) || article === undefined) return null
  /** Only a saved post points at an article. */
  if (article && value.state !== 'saved') return null
  return { id: value.id, state: value.state, article }
}

/**
 * Saves (with the article it became) or dismisses one of the reader's new posts, or dismisses all of them, or one
 * feed's, that the page listed (`before`, its `listedAt`).
 */
export const handleFeedItems = (request: Request) =>
  feeds.post(request, { log: 'feed items', parse: parseItemChange }, async ({ session, db, input }) => {
    if ('dismiss' in input)
      return noStoreJson(200, { dismissed: await dismissAll(db, session.userId, input.before, input.feed) })
    const changed = await setItemState(db, session.userId, input.id, input.state, input.article)
    return changed ? noStoreJson(200, { ok: true }) : fail(404, 'not_found')
  })

/** The Feed page's form: Unfollow, which lands back on the page with a notice. */
export const handleFeedForm = (request: Request) =>
  signedInForm(request, { log: 'feed change', next: '/account/feed' }, async ({ session, db, form }) => {
    const id = form.get('id')
    if (form.get('intent') !== 'unfollow' || typeof id !== 'string' || !isUuid(id))
      return seeOther('/account/feed?error=invalid')
    if (!(await removeFeed(db, session.userId, id))) return seeOther('/account/feed?error=missing')
    await recordEvent(db, 'feed.unfollowed', { userId: session.userId, ip: requestIp(request), detail: { feedId: id } })
    return seeOther('/account/feed?status=unfollowed')
  })
