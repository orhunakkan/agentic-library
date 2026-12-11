import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { SaveOutcome } from '~/client/features/articles/article-save'
import { FeedPage, RELOAD_AFTER_CHECK_MS } from '~/client/features/feeds/FeedPage'
import { privateBookHref } from '~/shared/content/private-book'
import type { FeedItemView, FeedState, FeedView } from '~/shared/feeds/contract'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

/** The article saver, which Save runs, and whether the page has hydrated, which a test without JavaScript turns off. */
const saver = vi.hoisted(() => ({ saveArticle: vi.fn<(url: string) => Promise<SaveOutcome>>() }))
const mounted = vi.hoisted(() => ({ value: true }))
vi.mock('~/client/features/articles/article-saver', () => ({
  loadSaver: async () => ({ saveArticle: saver.saveArticle, steps: {} }),
}))
vi.mock('~/client/lib/use-mounted', () => ({ useMounted: () => mounted.value }))

const FEED_ID = '0b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c'
const POST_ID = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const OTHER_ID = '2c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const ARTICLE_ID = '3d2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const LISTED = '2026-12-09T12:00:00.000Z'

const FEED: FeedView = {
  id: FEED_ID,
  title: 'Slow Reads',
  url: 'https://slow.example.com/feed.xml',
  siteUrl: 'https://slow.example.com/',
  checkedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  problem: null,
  stopped: false,
  newCount: 2,
}
const POST: FeedItemView = {
  id: POST_ID,
  feedId: FEED_ID,
  feedTitle: 'Slow Reads',
  title: 'On slow reading',
  url: 'https://slow.example.com/on-slow-reading',
  author: 'Ann Lee',
  summary: 'Read a page a day, and keep it.',
  publishedAt: '2026-12-07T10:00:00.000Z',
}
const NO_LINK: FeedItemView = { ...POST, id: OTHER_ID, title: 'A note without a link', url: null }

const ready = (more: Partial<Extract<FeedState, { state: 'ready' }>> = {}): FeedState => ({
  state: 'ready',
  feeds: [FEED],
  items: [POST, NO_LINK],
  max: 50,
  checking: false,
  listedAt: LISTED,
  imageBytesUsed: 0,
  limits: DEFAULT_LIMITS,
  testHosts: [],
  ...more,
})

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

/** The server, faked at `fetch`: each call answers the next of `answers`, and is kept with its path and body. */
function server(...answers: Response[]) {
  const calls: { path: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      calls.push({ path, body: JSON.parse(String(init.body)) })
      return answers.shift() ?? json(500, {})
    }),
  )
  return calls
}

const mountFeed = (
  state: FeedState = ready(),
  notice?: Parameters<typeof FeedPage>[0]['notice'],
  locale: TestLocale = 'en',
) => mountAt('/account/feed', <FeedPage state={state} notice={notice} />, { viewer: { username: 'ada' }, locale })

beforeEach(() => {
  mounted.value = true
  saver.saveArticle.mockReset()
})

describe('FeedPage', () => {
  it('lists the new posts with their feed, author, date and summary, and the feeds followed', async () => {
    await mountFeed()
    await expect.element(page.getByTestId('feed-title')).toHaveTextContent('Feed')
    const [first, second] = page.getByTestId('feed-item').elements()
    expect(first?.dataset.key).toBe(POST_ID)
    expect(first?.textContent).toContain('Slow Reads · Ann Lee · 7 Dec 2026')
    expect(first?.textContent).toContain('Read a page a day, and keep it.')
    const link = page.getByTestId('feed-item-link').first()
    await expect.element(link).toHaveAttribute('href', POST.url)
    await expect.element(link).toHaveAttribute('target', '_blank')
    await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer nofollow')
    expect(second?.querySelector('[data-testid="feed-item-link"]')).toBeNull()
    expect(second?.querySelector('[data-testid="feed-item-save"]')).toBeNull()
    expect(second?.querySelector('[data-testid="feed-item-dismiss"]')).not.toBeNull()
    const row = page.getByTestId('feed-row')
    expect(row.element().textContent).toContain('Slow Reads')
    expect(row.element().textContent).toContain('Checked 5 minutes ago')
    expect(page.getByTestId('feed-row-status').query()).toBeNull()
    await expectNoAxeViolations(document.body)
  })

  it('says when there is nothing new, and no feed followed', async () => {
    await mountFeed(ready({ feeds: [], items: [] }))
    await expect.element(page.getByTestId('feed-empty-items')).toHaveTextContent('Nothing new.')
    await expect.element(page.getByTestId('feed-empty-list')).toHaveTextContent('You don’t follow any feeds yet.')
    expect(page.getByTestId('feed-dismiss-all').query()).toBeNull()
  })

  it('follows a feed and loads the page again', async () => {
    const calls = server(json(201, { feed: { ...FEED, title: 'Atom & Eve' } }))
    const router = await mountFeed()
    const invalidate = vi.spyOn(router, 'invalidate')
    await page.getByTestId('feed-follow-url').fill('https://atom.example.net/')
    await page.getByTestId('feed-follow-submit').click()
    await expect.element(page.getByTestId('feed-follow-progress')).toHaveTextContent('Following Atom & Eve.')
    expect(calls).toEqual([{ path: '/account/feed/follow', body: { url: 'https://atom.example.net/' } }])
    expect(invalidate).toHaveBeenCalled()
    await expect.element(page.getByTestId('feed-follow-url')).toHaveValue('')
  })

  it('says why a follow was refused', async () => {
    const cases: [Response, string][] = [
      [json(422, { error: 'no_feed' }), 'Folio found no feed at that address.'],
      [json(409, { error: 'quota', max: 50 }), 'You follow 50 feeds, the most Folio keeps. Unfollow one first.'],
      [json(409, { error: 'exists', id: FEED_ID }), 'You already follow that feed.'],
      [json(404, { error: 'page_not_found' }), 'That site has no page at that address.'],
    ]
    server(...cases.map(([answer]) => answer))
    await mountFeed()
    await page.getByTestId('feed-follow-url').fill('https://slow.example.com/')
    for (const [, text] of cases) {
      await page.getByTestId('feed-follow-submit').click()
      await expect.element(page.getByTestId('feed-follow-error')).toHaveTextContent(text)
    }
    await expect.element(page.getByTestId('feed-follow-url')).toHaveAttribute('aria-invalid', 'true')
  })

  it('refuses a bad address before asking the server', async () => {
    const calls = server()
    await mountFeed()
    await page.getByTestId('feed-follow-submit').click()
    await expect.element(page.getByTestId('feed-follow-error')).toHaveTextContent('Paste a feed’s or a site’s address.')
    await page.getByTestId('feed-follow-url').fill('http://192.168.1.4/feed')
    await page.getByTestId('feed-follow-submit').click()
    await expect
      .element(page.getByTestId('feed-follow-error'))
      .toHaveTextContent('Folio can’t open addresses on a private network.')
    expect(calls).toEqual([])
  })

  it('saves a post with the article saver, marks it saved, and links the article', async () => {
    const calls = server(json(200, { ok: true }))
    let finish = (_: SaveOutcome) => {}
    saver.saveArticle.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await mountFeed()
    await page.getByTestId('feed-item-save').click()
    await expect.element(page.getByTestId('feed-item-status').first()).toHaveTextContent('Fetching the page…')
    expect(saver.saveArticle.mock.calls[0]?.[0]).toBe(POST.url)
    finish({ ok: true, id: ARTICLE_ID, failed: 0, capped: 0 })
    await expect.element(page.getByTestId('feed-item-read')).toHaveAttribute('href', privateBookHref(ARTICLE_ID))
    expect(calls).toEqual([{ path: '/account/feed/items', body: { id: POST_ID, state: 'saved', article: ARTICLE_ID } }])
    expect(page.getByTestId('feed-item-save').query()).toBeNull()
  })

  it('marks a post already saved as saved, with the article it is', async () => {
    const calls = server(json(200, { ok: true }))
    saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'exists', existingId: ARTICLE_ID } })
    await mountFeed()
    await page.getByTestId('feed-item-save').click()
    await expect.element(page.getByTestId('feed-item-read')).toBeVisible()
    expect(calls[0]?.body).toEqual({ id: POST_ID, state: 'saved', article: ARTICLE_ID })
  })

  it('keeps a post the save failed for, with why', async () => {
    const calls = server()
    saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
    await mountFeed()
    await page.getByTestId('feed-item-save').click()
    await expect
      .element(page.getByTestId('feed-item-error'))
      .toHaveTextContent(
        'Folio couldn’t find an article on that page. It may need a sign-in, or be mostly pictures or video.',
      )
    await expect.element(page.getByTestId('feed-item-save')).toBeEnabled()
    expect(calls).toEqual([])
  })

  it('dismisses a post', async () => {
    const calls = server(json(200, { ok: true }))
    await mountFeed()
    await page.getByTestId('feed-item-dismiss').first().click()
    await expect
      .poll(() =>
        page
          .getByTestId('feed-item')
          .elements()
          .map((el) => el.dataset.key),
      )
      .toEqual([OTHER_ID])
    expect(calls).toEqual([{ path: '/account/feed/items', body: { id: POST_ID, state: 'dismissed' } }])
  })

  it('keeps a post it couldn’t dismiss, and says so', async () => {
    server(json(404, { error: 'not_found' }))
    await mountFeed()
    await page.getByTestId('feed-item-dismiss').first().click()
    await expect.element(page.getByTestId('feed-item-error')).toHaveTextContent('Couldn’t dismiss it. Try again.')
    expect(page.getByTestId('feed-item').elements()).toHaveLength(2)
  })

  it('dismisses every new post', async () => {
    const calls = server(json(200, { dismissed: 2 }))
    await mountFeed()
    await page.getByTestId('feed-dismiss-all').click()
    await expect.element(page.getByTestId('feed-empty-items')).toHaveTextContent('Nothing new.')
    expect(calls).toEqual([{ path: '/account/feed/items', body: { dismiss: 'all', before: LISTED } }])
  })

  it('says when dismissing every post failed', async () => {
    server(json(500, {}))
    await mountFeed()
    await page.getByTestId('feed-dismiss-all').click()
    await expect.element(page.getByTestId('feed-dismiss-all-error')).toBeVisible()
    expect(page.getByTestId('feed-item').elements()).toHaveLength(2)
  })

  it('says a stopped feed was stopped, and a failing one why', async () => {
    await mountFeed(
      ready({
        feeds: [
          { ...FEED, stopped: true, problem: 'unavailable', checkedAt: null },
          { ...FEED, id: OTHER_ID, title: 'Broken', problem: 'refused' },
        ],
      }),
    )
    const [stopped, failing] = page.getByTestId('feed-row-status').elements()
    expect(stopped?.textContent).toBe(
      'Stopped: this feed hasn’t answered for over a week. Follow it again to try again.',
    )
    expect(failing?.textContent).toBe('The last check failed: the site didn’t let Folio in. It will try again.')
    expect(page.getByTestId('feed-row').first().element().textContent).toContain('Not checked yet')
  })

  it('unfollows with a plain form post, and shows what the post landed on', async () => {
    await mountFeed(ready(), 'unfollowed')
    await expect
      .element(page.getByTestId('feed-notice'))
      .toHaveTextContent('Unfollowed. Its posts are gone from your Feed.')
    const form = page.getByTestId('feed-unfollow').element().closest('form') as HTMLFormElement
    expect(form.getAttribute('method')).toBe('post')
    expect(form.getAttribute('action')).toBe('/account/feed')
    expect(Object.fromEntries(new FormData(form))).toEqual({ intent: 'unfollow', id: FEED_ID })
  })

  it('loads again once, 20 seconds after a page that started a check', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const router = await mountFeed(ready({ checking: true }))
      const invalidate = vi.spyOn(router, 'invalidate').mockResolvedValue()
      await expect.element(page.getByTestId('feed-checking')).toBeVisible()
      vi.advanceTimersByTime(RELOAD_AFTER_CHECK_MS - 1)
      expect(invalidate).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(invalidate).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(RELOAD_AFTER_CHECK_MS * 3)
      expect(invalidate).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('without JavaScript, lists the posts and feeds and says the Feed needs it', async () => {
    mounted.value = false
    await mountFeed()
    await expect.element(page.getByTestId('feed-needs-javascript')).toHaveTextContent('The Feed needs JavaScript.')
    expect(page.getByTestId('feed-item').elements()).toHaveLength(2)
    expect(page.getByTestId('feed-follow').query()).toBeNull()
    expect(page.getByTestId('feed-item-save').query()).toBeNull()
    expect(page.getByTestId('feed-item-dismiss').query()).toBeNull()
    expect(page.getByTestId('feed-dismiss-all').query()).toBeNull()
    await expect.element(page.getByTestId('feed-unfollow')).toBeVisible()
  })

  it('says when the reader is signed out', async () => {
    await mountFeed({ state: 'signed_out' })
    await expect
      .element(page.getByTestId('feed-error'))
      .toHaveTextContent('You’re signed out. Sign in again to see your Feed.')
  })

  it('is usable from the keyboard', async () => {
    server()
    await mountFeed()
    await userEvent.click(page.getByTestId('feed-follow-url'))
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement?.getAttribute('data-testid')).toBe('feed-follow-submit')
  })
})

/** The page for its text: the feed's name and the post's title, author and summary are accented, as they are data. */
const ACCENTED = ready({
  feeds: [{ ...FEED, title: 'Ŝłóŵ Ŕéàðŝ' }],
  items: [
    {
      ...POST,
      feedTitle: 'Ŝłóŵ Ŕéàðŝ',
      title: 'Óñ ŝłóŵ ŕéàðíñĝ',
      author: 'Àññ Łéé',
      summary: 'Ŕéàð à ṕàĝé à ðàý.',
      publishedAt: '2026-12-07T12:00:00.000Z',
    },
  ],
})

const follow = async (url: string) => {
  if (url) await page.getByTestId('feed-follow-url').fill(url)
  await page.getByTestId('feed-follow-submit').click()
}
const refusedWith = (answer: Response) => async () => {
  server(answer)
  await follow('https://slow.example.com/')
  return 'feed-follow-error'
}

/**
 * Each state the page shows after the reader does something, for its text: what is done once the page is open,
 * answering the test id that shows once the state is reached, and what is set up before it opens.
 */
const TEXT_STATES: [string, () => Promise<string>, (() => void)?][] = [
  ['without JavaScript', async () => 'feed-needs-javascript', () => (mounted.value = false)],
  [
    'looking for a feed',
    async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise(() => {})),
      )
      await follow('https://slow.example.com/')
      return 'feed-follow-progress'
    },
  ],
  [
    'having followed a feed',
    async () => {
      server(json(201, { feed: { ...FEED, title: 'Àţóḿ & Éṽé' } }))
      await follow('https://slow.example.com/')
      await expect.element(page.getByTestId('feed-follow-progress')).not.toBeEmptyDOMElement()
      return 'feed-follow-progress'
    },
  ],
  [
    'with no address',
    async () => {
      server()
      await follow('')
      return 'feed-follow-error'
    },
  ],
  ['with no feed found', refusedWith(json(422, { error: 'no_feed' }))],
  ['with a feed already followed', refusedWith(json(409, { error: 'exists', id: FEED_ID }))],
  ['with no room', refusedWith(json(409, { error: 'quota', max: 50 }))],
  ['after following too much', refusedWith(json(429, { error: 'limited', retryAt: null }))],
  ['when the follow fails', refusedWith(json(500, {}))],
  [
    'saving a post',
    async () => {
      saver.saveArticle.mockImplementation(() => new Promise(() => {}))
      await page.getByTestId('feed-item-save').click()
      await expect.element(page.getByTestId('feed-item-status')).not.toBeEmptyDOMElement()
      return 'feed-item-status'
    },
  ],
  [
    'having saved a post',
    async () => {
      server(json(200, { ok: true }))
      saver.saveArticle.mockResolvedValue({ ok: true, id: ARTICLE_ID, failed: 0, capped: 0 })
      await page.getByTestId('feed-item-save').click()
      return 'feed-item-read'
    },
  ],
  [
    'when saving a post failed',
    async () => {
      server()
      saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
      await page.getByTestId('feed-item-save').click()
      return 'feed-item-error'
    },
  ],
  [
    'when dismissing a post failed',
    async () => {
      server(json(404, { error: 'not_found' }))
      await page.getByTestId('feed-item-dismiss').click()
      return 'feed-item-error'
    },
  ],
  [
    'when dismissing every post failed',
    async () => {
      server(json(500, {}))
      await page.getByTestId('feed-dismiss-all').click()
      return 'feed-dismiss-all-error'
    },
  ],
]

async function showState(act: () => Promise<string>, before?: () => void, locale: TestLocale = 'en') {
  before?.()
  await mountFeed(ACCENTED, undefined, locale)
  await expect.element(page.getByTestId(await act())).toBeVisible()
}

/**
 * The page's text with each time written as its ISO value: Intl writes a time in words of its own, such as a month's
 * name, which the pseudo-locale's catalogue doesn't accent.
 */
function textWithoutTimes(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time')) time.textContent = time.dateTime
  return visibleText(document.body)
}

describe('FeedPage’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, act, before) => {
    await showState(act, before)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, act, before) => {
    await showState(act, before, 'en-XA')
    expect(untranslatedWords(textWithoutTimes(), ['Folio'])).toEqual([])
  })
})
