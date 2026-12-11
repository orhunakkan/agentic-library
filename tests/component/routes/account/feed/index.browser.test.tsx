import '~/client/styles/app.css'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/feed/index'
import type { FeedItemView, FeedProblem, FeedState, FeedView } from '~/shared/feeds/contract'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountRoute } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getFeed: vi.fn<() => Promise<FeedState>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/feeds/actions', () => ({ handleFeedForm: vi.fn() }))

/** The moment the page is read at, so “Checked … ago” reads the same on every run. */
const NOW = Date.parse('2026-12-09T12:00:00Z')

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A feed checked `minutesAgo` before NOW; its name is accented, as data stays as it is in every language. */
function feed(n: number, minutesAgo: number | null, more: Partial<FeedView> = {}): FeedView {
  return {
    id: `${n}b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c`,
    title: `Ŝłóŵ Ŕéàðŝ ${n}`,
    url: `https://slow${n}.example.com/feed.xml`,
    siteUrl: `https://slow${n}.example.com/`,
    checkedAt: minutesAgo === null ? null : new Date(NOW - minutesAgo * 60_000).toISOString(),
    problem: null,
    stopped: false,
    newCount: 0,
    ...more,
  }
}

const PROBLEMS: FeedProblem[] = [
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

const FEEDS: FeedView[] = [
  feed(1, 0),
  feed(2, 1),
  feed(3, 5),
  feed(4, 60),
  feed(5, 180),
  feed(6, 60 * 24),
  feed(7, 60 * 72),
  feed(8, null),
  ...PROBLEMS.map((problem, i) => feed(10 + i, 30, { problem })),
  feed(30, 30, { problem: 'page_not_found', stopped: true }),
  feed(31, 30, { problem: 'unavailable', stopped: true }),
]

/** A new post; its title, feed, author and summary are accented, as they are data. */
const post = (n: number, more: Partial<FeedItemView> = {}): FeedItemView => ({
  id: `${n}c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f`,
  feedId: FEEDS[0]?.id ?? '',
  feedTitle: 'Ŝłóŵ Ŕéàðŝ 1',
  title: `Óñ ŝłóŵ ŕéàðíñĝ ${n}`,
  url: `https://slow1.example.com/post-${n}`,
  author: 'Àññ Łéé',
  summary: 'Ŕéàð à ṕàĝé à ðàý, àñð ķééṕ íţ.',
  publishedAt: '2026-12-07T12:00:00.000Z',
  ...more,
})

const ready = (more: Partial<Extract<FeedState, { state: 'ready' }>> = {}): FeedState => ({
  state: 'ready',
  feeds: [],
  items: [],
  max: 50,
  checking: false,
  listedAt: '2026-12-09T12:00:00.000Z',
  imageBytesUsed: 0,
  limits: DEFAULT_LIMITS,
  testHosts: [],
  ...more,
})

/** Every state the page shows, for its text: the address's search, and what the loader answers. */
const STATES: [string, string, FeedState][] = [
  ['following nothing', '', ready()],
  [
    'with feeds and new posts',
    '',
    ready({ feeds: FEEDS, items: [post(1), post(2, { url: null, author: '', publishedAt: null, summary: '' })] }),
  ],
  ['while checking the feeds', '', ready({ feeds: [feed(1, null)], checking: true })],
  ['after unfollowing', '?status=unfollowed', ready()],
  ...['missing', 'invalid', 'unavailable'].map((error): [string, string, FeedState] => [
    `after the error ${error}`,
    `?error=${error}`,
    ready(),
  ]),
  ['signed out', '', { state: 'signed_out' }],
  ['unavailable', '', { state: 'unavailable' }],
]

async function openFeed(query: string, state: FeedState, locale: TestLocale = 'en') {
  server.getFeed.mockResolvedValue(state)
  const router = await mountRoute(
    Route,
    '/account/feed/',
    { sourceUrl: null },
    { url: `/account/feed${query}`, context: { viewer: { username: 'àðà' }, locale } },
  )
  await expect.element(page.getByTestId('feed-title')).toBeVisible()
  if (state.state === 'ready') await expect.element(page.getByTestId('feed-follow-url')).toBeVisible()
  return router
}

/**
 * The page's text with each time written as its ISO value: Intl writes a time in words of its own, such as a month's
 * name, which the pseudo-locale's catalogue doesn't accent.
 */
function textWithoutTimes(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time')) time.textContent = time.dateTime
  return visibleText(document.body)
}

describe('the Feed page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, query, state) => {
    const router = await openFeed(query, state)
    expect({ title: pageTitle(router), text: visibleText(document.body) }).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, query, state) => {
    const router = await openFeed(query, state, 'en-XA')
    expect(untranslatedWords([pageTitle(router), ...textWithoutTimes()], ['Folio'])).toEqual([])
  })
})
