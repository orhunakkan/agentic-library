import { post } from '~/client/lib/post'
import {
  ARTICLE_URL_PROBLEMS,
  type ArticleUrlProblem,
  WEB_FETCH_PROBLEMS,
  type WebFetchProblem,
} from '~/shared/articles/contract'
import type { FeedItemState, FeedProblem, FeedView } from '~/shared/feeds/contract'
import { isObject, isOneOf } from '~/shared/lib/json-shape'

/** Why a follow was refused. */
export type FollowProblem =
  | ArticleUrlProblem
  | WebFetchProblem
  | 'no_feed'
  | 'exists'
  | 'quota'
  | 'limited'
  | 'busy'
  | 'signed_out'
  | 'failed'

export interface FollowFailure {
  problem: FollowProblem
  /** The feed already followed, for `exists`. */
  existingId?: string
  /** When to try again, for `limited`. */
  retryAt?: string | null
  /** The most feeds a reader follows, for `quota`. */
  max?: number
}

export type FollowResult = { ok: true; feed: FeedView } | { ok: false; failure: FollowFailure }

const CODES: readonly FollowProblem[] = [
  ...WEB_FETCH_PROBLEMS,
  'no_feed',
  'exists',
  'quota',
  'limited',
  'busy',
  'signed_out',
]
const FEED_PROBLEMS: readonly FeedProblem[] = [...WEB_FETCH_PROBLEMS, 'not_feed', 'unreadable']

const failed = (failure: FollowFailure): FollowResult => ({ ok: false, failure })

const stringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

/** The followed feed in an answer, or null when it isn't a whole one. */
function feedViewOf(value: unknown): FeedView | null {
  if (!isObject(value)) return null
  const { id, title, url, siteUrl, checkedAt, problem, stopped, newCount } = value
  if (typeof id !== 'string' || typeof title !== 'string' || typeof url !== 'string') return null
  if (!stringOrNull(siteUrl) || !stringOrNull(checkedAt) || typeof stopped !== 'boolean') return null
  if (typeof newCount !== 'number' || (problem !== null && !isOneOf(problem, FEED_PROBLEMS))) return null
  return { id, title, url, siteUrl, checkedAt, problem, stopped, newCount }
}

function refusal(body: Record<string, unknown>): FollowFailure {
  const { error, reason, id, retryAt, max } = body
  if (error === 'invalid') return { problem: isOneOf(reason, ARTICLE_URL_PROBLEMS) ? reason : 'failed' }
  const problem = isOneOf(error, CODES) ? error : 'failed'
  if (problem === 'exists' && typeof id === 'string') return { problem, existingId: id }
  if (problem === 'limited') return { problem, retryAt: typeof retryAt === 'string' ? retryAt : null }
  if (problem === 'quota' && typeof max === 'number') return { problem, max }
  return { problem }
}

/** Follows the feed at a feed's or a site's address. */
export async function followFeed(url: string): Promise<FollowResult> {
  let response: Response
  let body: Record<string, unknown>
  try {
    response = await post('/account/feed/follow', { url })
    body = (await response.json()) as Record<string, unknown>
  } catch {
    return failed({ problem: 'failed' })
  }
  if (!response.ok) return failed(refusal(isObject(body) ? body : {}))
  const feed = feedViewOf(isObject(body) ? body.feed : null)
  return feed ? { ok: true, feed } : failed({ problem: 'failed' })
}

/** Marks a new post saved, with the article it became, or dismissed; false when that didn't happen. */
export async function setFeedItem(id: string, state: FeedItemState, article?: string): Promise<boolean> {
  try {
    const response = await post('/account/feed/items', article ? { id, state, article } : { id, state })
    return response.ok
  } catch {
    return false
  }
}

/**
 * Dismisses every new post, or one feed's, that the page listed at `listedAt`; answers how many, or null when it
 * failed.
 */
export async function dismissAllItems(listedAt: string, feedId?: string): Promise<number | null> {
  const dismissal = { dismiss: 'all', before: listedAt }
  try {
    const response = await post('/account/feed/items', feedId ? { ...dismissal, feed: feedId } : dismissal)
    const body: unknown = await response.json()
    return response.ok && isObject(body) && typeof body.dismissed === 'number' ? body.dismissed : null
  } catch {
    return null
  }
}
