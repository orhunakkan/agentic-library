import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  checkedText,
  EMPTY_FOLLOWING,
  EMPTY_ITEMS,
  FEED_DONE_TEXT,
  FEED_INTRO,
  FEED_NEEDS_JAVASCRIPT,
  FEED_NOTICE_TEXT,
  feedStatusText,
  followProblemText,
} from '~/client/features/feeds/feed-messages'
import type { FeedProblem, FeedView } from '~/shared/feeds/contract'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
/** A message as an English page shows it, or null for none. */
const say = (message: MessageDescriptor | null) => message && english._(message)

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
    expect(say(followProblemText({ problem: 'no_feed' }))).toBe('Folio found no feed at that address.')
    expect(say(followProblemText({ problem: 'quota', max: 50 }))).toBe(
      'You follow 50 feeds, the most Folio keeps. Unfollow one first.',
    )
    expect(say(followProblemText({ problem: 'quota' }))).toBe(
      'You follow as many feeds as Folio keeps. Unfollow one first.',
    )
    expect(say(followProblemText({ problem: 'exists' }))).toBe('You already follow that feed.')
    expect(say(followProblemText({ problem: 'empty' }))).toBe('Paste a feed’s or a site’s address.')
    expect(say(followProblemText({ problem: 'signed_out' }))).toBe('You’re signed out. Sign in again to follow feeds.')
  })

  it('says when to try again after following a lot', () => {
    expect(say(followProblemText({ problem: 'limited', retryAt: '2026-12-09T11:05:00.000Z' }, 'UTC'))).toBe(
      'You’ve followed a lot of feeds in the last hour. Try again after 11:05.',
    )
    expect(say(followProblemText({ problem: 'limited', retryAt: null }))).toBe(
      'You’ve followed a lot of feeds in the last hour. Try again later.',
    )
  })

  it('words an address or fetch problem as an article’s', () => {
    expect(say(followProblemText({ problem: 'private_host' }))).toBe('Folio can’t open addresses on a private network.')
    expect(say(followProblemText({ problem: 'unavailable' }))).toBe(
      'Couldn’t reach that site. Check the address and try again.',
    )
  })
})

describe('feedStatusText', () => {
  it('says nothing of a feed that works', () => {
    expect(say(feedStatusText(FEED))).toBeNull()
  })

  it('says why the last check failed', () => {
    expect(say(feedStatusText({ ...FEED, problem: 'unavailable' }))).toBe(
      'The last check failed: Folio couldn’t reach the site. It will try again.',
    )
    expect(say(feedStatusText({ ...FEED, problem: 'unreadable' }))).toBe(
      'The last check failed: Folio couldn’t read a feed there. It will try again.',
    )
  })

  it('says a stopped feed was stopped, and how to start it again', () => {
    expect(say(feedStatusText({ ...FEED, problem: 'unavailable', stopped: true }))).toBe(
      'Stopped: this feed hasn’t answered for over a week. Follow it again to try again.',
    )
    expect(say(feedStatusText({ ...FEED, problem: 'page_not_found', stopped: true }))).toBe(
      'Stopped: the site no longer has this feed. Follow it again to try again.',
    )
  })
})

describe('checkedText', () => {
  it('says when the feed was last checked', () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    expect(say(checkedText('en', '2026-12-09T11:55:00.000Z', now))).toBe('Checked 5 minutes ago')
    expect(say(checkedText('en', null, now))).toBe('Not checked yet')
  })

  it('counts in the largest unit that fits', () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    const checked = (minutes: number) => say(checkedText('en', new Date(now - minutes * 60_000).toISOString(), now))
    expect([checked(0), checked(1), checked(60), checked(180), checked(60 * 24), checked(60 * 72)]).toEqual([
      'Checked just now',
      'Checked 1 minute ago',
      'Checked 1 hour ago',
      'Checked 3 hours ago',
      'Checked 1 day ago',
      'Checked 3 days ago',
    ])
  })

  it('writes a thousand days or more without grouping, as it did before translation', () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    expect(say(checkedText('en', new Date(now - 1200 * 86_400_000).toISOString(), now))).toBe('Checked 1200 days ago')
  })

  it('takes now as now when it isn’t given', () => {
    expect(say(checkedText('en', new Date().toISOString()))).toBe('Checked just now')
  })
})

describe('the messages in the pseudo-locale', () => {
  const pseudo = testI18n('en-XA')
  const now = Date.parse('2026-12-09T12:00:00Z')
  const problems: FeedProblem[] = [
    'blocked',
    'page_not_found',
    'refused',
    'not_html',
    'not_feed',
    'unreadable',
    'too_large',
    'too_many_redirects',
    'unavailable',
  ]
  const messages: (MessageDescriptor | null)[] = [
    FEED_INTRO,
    EMPTY_FOLLOWING,
    EMPTY_ITEMS,
    FEED_NEEDS_JAVASCRIPT,
    ...Object.values(FEED_DONE_TEXT),
    ...Object.values(FEED_NOTICE_TEXT),
    ...(['no_feed', 'exists', 'empty', 'signed_out', 'quota', 'limited'] as const).map((problem) =>
      followProblemText({ problem }),
    ),
    followProblemText({ problem: 'quota', max: 50 }),
    followProblemText({ problem: 'limited', retryAt: '2026-12-09T11:05:00.000Z' }, 'UTC', 'en-XA'),
    ...problems.map((problem) => feedStatusText({ ...FEED, problem })),
    ...problems.map((problem) => feedStatusText({ ...FEED, problem, stopped: true })),
    checkedText('en-XA', null, now),
    ...[0, 1, 5, 60, 180, 1440, 4320].map((minutes) =>
      checkedText('en-XA', new Date(now - minutes * 60_000).toISOString(), now),
    ),
  ]

  it('leaves no English', () => {
    const texts = messages.flatMap((message) => (message ? [pseudo._(message)] : []))
    expect(untranslatedWords(texts, ['Folio'])).toEqual([])
  })
})
