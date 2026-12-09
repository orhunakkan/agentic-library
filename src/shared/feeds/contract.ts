import type { WebFetchProblem } from '../articles/contract.ts'
import type { InstanceLimits } from '../limits/limits.ts'

/** The most bytes Folio reads of a feed. */
export const MAX_FEED_BYTES = 5 * 1024 * 1024

/**
 * Why a feed couldn't be read: a fetch problem, a body that is neither a feed nor a page (`not_feed`), or one that
 * didn't parse as a feed (`unreadable`).
 */
export type FeedProblem = WebFetchProblem | 'not_feed' | 'unreadable'

/** The most feeds a reader follows. */
export const MAX_FEEDS = 50

/** What a feed's refusal says, as the follow and items routes answer it. */
export type FeedErrorCode =
  | 'signed_out'
  | 'invalid'
  | 'not_found'
  | 'exists'
  | 'quota'
  | 'limited'
  | 'busy'
  | 'failed'
  | 'no_feed'
  | WebFetchProblem

/** A feed the reader follows. */
export interface FeedView {
  id: string
  title: string
  url: string
  siteUrl: string | null
  /** When Folio last read it, or null before the first check after following. */
  checkedAt: string | null
  /** Why the last check failed, or null when it worked. */
  problem: FeedProblem | null
  /** Whether Folio stopped checking it, after 14 failures in a row (about ten days) or a 410. */
  stopped: boolean
  /** How many of its posts are new. */
  newCount: number
}

/** A new post in one of the reader's feeds. */
export interface FeedItemView {
  id: string
  feedId: string
  feedTitle: string
  title: string
  /** The post's own page, or null when the feed gave none Folio would fetch. */
  url: string | null
  author: string
  summary: string
  publishedAt: string | null
}

/** What the reader does with a new post. */
export type FeedItemState = 'saved' | 'dismissed'

/** The Feed page's data. `checking` is true when opening it started a check of the reader's feeds. */
export type FeedState =
  | {
      state: 'ready'
      feeds: FeedView[]
      items: FeedItemView[]
      max: number
      /** When the posts were listed, by the database's clock; Dismiss all dismisses only those found by then. */
      listedAt: string
      checking: boolean
      imageBytesUsed: number
      limits: InstanceLimits
      testHosts: string[]
    }
  | { state: 'signed_out' }
  | { state: 'unavailable' }
