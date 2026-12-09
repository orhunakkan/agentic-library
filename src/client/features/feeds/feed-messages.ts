import { articleProblemText } from '~/client/features/articles/article-messages'
import { agoText } from '~/client/features/github-repos/repo-messages'
import { timeOfDay } from '~/client/lib/format'
import type { FeedProblem, FeedView } from '~/shared/feeds/contract'
import type { FollowFailure } from './feed-client'

export const FEED_INTRO =
  'Posts from the sites you follow. Save one to read it here, or dismiss it. Folio checks each feed about once an hour.'
export const EMPTY_FOLLOWING = 'You don’t follow any feeds yet.'
export const EMPTY_ITEMS = 'Nothing new.'
export const FEED_NEEDS_JAVASCRIPT = 'The Feed needs JavaScript.'

/** What the Feed page's form posts land on. */
export const FEED_DONE_TEXT = { unfollowed: 'Unfollowed. Its posts are gone from your Feed.' } as const
export type FeedDone = keyof typeof FEED_DONE_TEXT

export const FEED_NOTICE_TEXT = {
  missing: 'That feed wasn’t found. You may have unfollowed it already.',
  invalid: 'That request wasn’t understood. Try again.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
} as const
export type FeedError = keyof typeof FEED_NOTICE_TEXT

/** Why a follow was refused, worded as the article refusals are where they are the same. */
export function followProblemText(failure: FollowFailure, timeZone?: string): string {
  const { problem } = failure
  if (problem === 'no_feed') return 'Folio found no feed at that address.'
  if (problem === 'exists') return 'You already follow that feed.'
  if (problem === 'empty') return 'Paste a feed’s or a site’s address.'
  if (problem === 'signed_out') return 'You’re signed out. Sign in again to follow feeds.'
  if (problem === 'quota')
    return failure.max === undefined
      ? 'You follow as many feeds as Folio keeps. Unfollow one first.'
      : `You follow ${failure.max} feeds, the most Folio keeps. Unfollow one first.`
  if (problem === 'limited') {
    const base = 'You’ve followed a lot of feeds in the last hour.'
    return failure.retryAt
      ? `${base} Try again after ${timeOfDay(failure.retryAt, timeZone)}.`
      : `${base} Try again later.`
  }
  return articleProblemText(problem)
}

const LAST_CHECK: Record<FeedProblem, string> = {
  blocked: 'the feed’s address is on a private network',
  page_not_found: 'the site has no feed at that address',
  refused: 'the site didn’t let Folio in',
  not_html: 'Folio couldn’t read a feed there',
  not_feed: 'Folio couldn’t read a feed there',
  unreadable: 'Folio couldn’t read a feed there',
  too_large: 'the feed is over 5 MB',
  too_many_redirects: 'the address redirects too many times',
  unavailable: 'Folio couldn’t reach the site',
}

/** What is wrong with a feed: why it was stopped, or why its last check failed; null when nothing is. */
export function feedStatusText(feed: FeedView): string | null {
  if (feed.stopped)
    return feed.problem === 'page_not_found'
      ? 'Stopped: the site no longer has this feed. Follow it again to try again.'
      : 'Stopped: this feed hasn’t answered for over a week. Follow it again to try again.'
  return feed.problem ? `The last check failed: ${LAST_CHECK[feed.problem]}. It will try again.` : null
}

/** When Folio last checked a feed. */
export const checkedText = (checkedAt: string | null, now = Date.now()) =>
  checkedAt ? `Checked ${agoText(checkedAt, now)}` : 'Not checked yet'
