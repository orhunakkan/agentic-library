import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { agoOf, articleProblemText, clockTime } from '~/client/features/articles/article-messages'
import type { FeedProblem, FeedView } from '~/shared/feeds/contract'
import { formatCount } from '~/shared/i18n/intl-format'
import type { FollowFailure } from './feed-client'

export const FEED_INTRO = msg`Posts from the sites you follow. Save one to read it here, or dismiss it. Folio checks each feed about once an hour.`
export const EMPTY_FOLLOWING = msg`You don’t follow any feeds yet.`
export const EMPTY_ITEMS = msg`Nothing new.`
export const FEED_NEEDS_JAVASCRIPT = msg`The Feed needs JavaScript.`

/** What the Feed page's form posts land on. */
export const FEED_DONE_TEXT = { unfollowed: msg`Unfollowed. Its posts are gone from your Feed.` } as const
export type FeedDone = keyof typeof FEED_DONE_TEXT

export const FEED_NOTICE_TEXT = {
  missing: msg`That feed wasn’t found. You may have unfollowed it already.`,
  invalid: msg`That request wasn’t understood. Try again.`,
  unavailable: msg`Something went wrong. Try again in a few minutes.`,
} as const
export type FeedError = keyof typeof FEED_NOTICE_TEXT

/**
 * Why a follow was refused, worded as the article refusals are where they are the same. `locale` is the page's, which
 * the time to try again is written in.
 */
export function followProblemText(failure: FollowFailure, timeZone?: string, locale?: string): MessageDescriptor {
  const { problem } = failure
  if (problem === 'no_feed') return msg`Folio found no feed at that address.`
  if (problem === 'exists') return msg`You already follow that feed.`
  if (problem === 'empty') return msg`Paste a feed’s or a site’s address.`
  if (problem === 'signed_out') return msg`You’re signed out. Sign in again to follow feeds.`
  if (problem === 'quota') {
    const { max } = failure
    return max === undefined
      ? msg`You follow as many feeds as Folio keeps. Unfollow one first.`
      : msg`You follow ${max} feeds, the most Folio keeps. Unfollow one first.`
  }
  if (problem === 'limited') {
    if (!failure.retryAt) return msg`You’ve followed a lot of feeds in the last hour. Try again later.`
    const time = clockTime(failure.retryAt, locale, timeZone)
    return msg`You’ve followed a lot of feeds in the last hour. Try again after ${time}.`
  }
  return articleProblemText(problem)
}

const LAST_CHECK: Record<FeedProblem, MessageDescriptor> = {
  blocked: msg`The last check failed: the feed’s address is on a private network. It will try again.`,
  page_not_found: msg`The last check failed: the site has no feed at that address. It will try again.`,
  refused: msg`The last check failed: the site didn’t let Folio in. It will try again.`,
  not_html: msg`The last check failed: Folio couldn’t read a feed there. It will try again.`,
  not_feed: msg`The last check failed: Folio couldn’t read a feed there. It will try again.`,
  unreadable: msg`The last check failed: Folio couldn’t read a feed there. It will try again.`,
  too_large: msg`The last check failed: the feed is over 5 MB. It will try again.`,
  too_many_redirects: msg`The last check failed: the address redirects too many times. It will try again.`,
  unavailable: msg`The last check failed: Folio couldn’t reach the site. It will try again.`,
}

/** What is wrong with a feed: why it was stopped, or why its last check failed; null when nothing is. */
export function feedStatusText(feed: FeedView): MessageDescriptor | null {
  if (feed.stopped)
    return feed.problem === 'page_not_found'
      ? msg`Stopped: the site no longer has this feed. Follow it again to try again.`
      : msg`Stopped: this feed hasn’t answered for over a week. Follow it again to try again.`
  return feed.problem ? LAST_CHECK[feed.problem] : null
}

/** When Folio last checked a feed, written for `locale`. */
export function checkedText(locale: string, checkedAt: string | null, now = Date.now()): MessageDescriptor {
  if (!checkedAt) return msg`Not checked yet`
  const ago = agoOf(checkedAt, now)
  if (ago.unit === 'now') return msg`Checked just now`
  const { count } = ago
  const span = formatCount(locale, count)
  if (ago.unit === 'minute')
    return msg`Checked ${plural(count, { one: `${span} minute ago`, other: `${span} minutes ago` })}`
  if (ago.unit === 'hour') return msg`Checked ${plural(count, { one: `${span} hour ago`, other: `${span} hours ago` })}`
  return msg`Checked ${plural(count, { one: `${span} day ago`, other: `${span} days ago` })}`
}
