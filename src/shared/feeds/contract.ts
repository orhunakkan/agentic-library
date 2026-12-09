import type { WebFetchProblem } from '../articles/contract.ts'

/** The most bytes Folio reads of a feed. */
export const MAX_FEED_BYTES = 5 * 1024 * 1024

/**
 * Why a feed couldn't be read: a fetch problem, a body that is neither a feed nor a page (`not_feed`), or one that
 * didn't parse as a feed (`unreadable`).
 */
export type FeedProblem = WebFetchProblem | 'not_feed' | 'unreadable'
