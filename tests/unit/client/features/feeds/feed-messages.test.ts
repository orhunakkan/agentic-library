import { describe, expect, it } from 'vitest'
import { checkedText, feedStatusText, followProblemText } from '~/client/features/feeds/feed-messages'
import type { FeedView } from '~/shared/feeds/contract'

const FEED: FeedView = {
  id: 'f1',
  title: 'Slow Reads',
  url: 'https://slow.example.com/feed.xml',
  siteUrl: null,
  checkedAt: null,
  problem: null,
  stopped: false,
  newCount: 0,
}

describe('followProblemText', () => {
  it('words the feed’s own refusals', () => {
    expect(followProblemText({ problem: 'no_feed' })).toBe('Folio found no feed at that address.')
    expect(followProblemText({ problem: 'quota', max: 50 })).toBe(
      'You follow 50 feeds, the most Folio keeps. Unfollow one first.',
    )
    expect(followProblemText({ problem: 'quota' })).toBe('You follow as many feeds as Folio keeps. Unfollow one first.')
    expect(followProblemText({ problem: 'exists' })).toBe('You already follow that feed.')
    expect(followProblemText({ problem: 'empty' })).toBe('Paste a feed’s or a site’s address.')
    expect(followProblemText({ problem: 'signed_out' })).toBe('You’re signed out. Sign in again to follow feeds.')
  })

  it('says when to try again after following a lot', () => {
    expect(followProblemText({ problem: 'limited', retryAt: '2026-12-09T11:05:00.000Z' }, 'UTC')).toBe(
      'You’ve followed a lot of feeds in the last hour. Try again after 11:05.',
    )
    expect(followProblemText({ problem: 'limited', retryAt: null })).toBe(
      'You’ve followed a lot of feeds in the last hour. Try again later.',
    )
  })

  it('words an address or fetch problem as an article’s', () => {
    expect(followProblemText({ problem: 'private_host' })).toBe('Folio can’t open addresses on a private network.')
    expect(followProblemText({ problem: 'unavailable' })).toBe(
      'Couldn’t reach that site. Check the address and try again.',
    )
  })
})

describe('feedStatusText', () => {
  it('says nothing of a feed that works', () => {
    expect(feedStatusText(FEED)).toBeNull()
  })

  it('says why the last check failed', () => {
    expect(feedStatusText({ ...FEED, problem: 'unavailable' })).toBe(
      'The last check failed: Folio couldn’t reach the site. It will try again.',
    )
    expect(feedStatusText({ ...FEED, problem: 'unreadable' })).toBe(
      'The last check failed: Folio couldn’t read a feed there. It will try again.',
    )
  })

  it('says a stopped feed was stopped, and how to start it again', () => {
    expect(feedStatusText({ ...FEED, problem: 'unavailable', stopped: true })).toBe(
      'Stopped: this feed hasn’t answered for over a week. Follow it again to try again.',
    )
    expect(feedStatusText({ ...FEED, problem: 'page_not_found', stopped: true })).toBe(
      'Stopped: the site no longer has this feed. Follow it again to try again.',
    )
  })
})

describe('checkedText', () => {
  it('says when the feed was last checked', () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    expect(checkedText('2026-12-09T11:55:00.000Z', now)).toBe('Checked 5 minutes ago')
    expect(checkedText(null, now)).toBe('Not checked yet')
  })
})
