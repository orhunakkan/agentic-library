import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route as ArticlesRoute } from '~/routes/account/articles/index'
import { Route as ShareRoute } from '~/routes/share'
import type { ArticlesState } from '~/shared/articles/contract'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { SHARE_CACHE, SHARE_SAVED_HEADER, sharedLinkUrl } from '~/shared/share/stash'
import { expectNoAxeViolations } from '../../support/client/axe'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoutes } from '../../support/client/router'

const server = vi.hoisted(() => ({ getArticles: vi.fn<() => Promise<ArticlesState>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route files also serve POSTs; those handlers are server code, which never runs in the browser. */
vi.mock('~/server/articles/actions', () => ({ handleArticlesForm: vi.fn() }))
vi.mock('~/server/share', () => ({ handleSharePost: vi.fn() }))

const READY: ArticlesState = {
  state: 'ready',
  articles: [],
  max: 500,
  limits: DEFAULT_LIMITS,
  testHosts: [],
  imageBytesUsed: 0,
  mail: null,
  mailWaiting: [],
  summary: { on: false, answers: null, filing: false },
}

let posted: string[]

const SHARE_ID = '0b8a5f1e-3c2d-4e6f-8a9b-1c2d3e4f5a6b'

beforeEach(async () => {
  await caches.delete(SHARE_CACHE)
  server.getArticles.mockResolvedValue(READY)
  posted = []
  /** The save's fetch never answers, so the page stays on its first step. */
  vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    posted.push(String(input))
    return new Promise<Response>(() => {})
  })
})

const share = (query: string, locale: TestLocale = 'en') =>
  mountRoutes(
    [
      { route: ShareRoute, path: '/share' },
      { route: ArticlesRoute, path: '/account/articles/' },
    ],
    { sourceUrl: null },
    { url: `/share${query}`, context: { viewer: { username: 'ada' }, locale } },
  )

describe('the share page', () => {
  it('has no accessibility problems', async () => {
    await share('?title=A+quote&text=It+is+a+truth+universally+acknowledged')
    await expect.element(page.getByTestId('share-no-link')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('takes an address shared in text to Articles, fills the field and starts the save', async () => {
    /** The service worker's mark that the share came from the share sheet. */
    await (await caches.open(SHARE_CACHE)).put(
      sharedLinkUrl(SHARE_ID),
      new Response(null, { headers: { [SHARE_SAVED_HEADER]: String(Date.now()) } }),
    )
    const query = new URLSearchParams({
      title: 'A long read',
      text: 'A long read https://a.example/story worth it',
      share: SHARE_ID,
    })
    const router = await share(`?${query}`)
    await expect.element(page.getByTestId('articles-title')).toHaveTextContent('Articles')
    await expect.element(page.getByRole('textbox', { name: 'Article address' })).toHaveValue('https://a.example/story')
    await expect.element(page.getByTestId('articles-progress')).toHaveTextContent('Fetching the page…')
    expect(posted).toEqual(['/account/articles/fetch'])
    await vi.waitFor(() => expect(router.state.location.href).toBe('/account/articles'))
  })

  it('only fills the field for a link with no share mark, as from another site', async () => {
    await share(`?${new URLSearchParams({ url: 'https://a.example/story', share: SHARE_ID })}`)
    await expect.element(page.getByRole('textbox', { name: 'Article address' })).toHaveValue('https://a.example/story')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(posted).toEqual([])
  })

  it('finds a link in text the address bar would read as JSON', async () => {
    await share(`?${new URLSearchParams({ text: '["https://a.example/story"]' })}`)
    await expect.element(page.getByRole('textbox', { name: 'Article address' })).toHaveValue('https://a.example/story')
  })

  it('says so, with a way to Articles, when what was shared had no link', async () => {
    const router = await share('?title=A+quote&text=It+is+a+truth+universally+acknowledged')
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect
      .element(page.getByText('Folio can save a link to a web page, or a book file. What was shared had neither.'))
      .toBeVisible()
    await expect.element(page.getByTestId('share-no-link')).toHaveAttribute('href', '/account/articles')
    expect(router.state.location.pathname).toBe('/share')
    expect(posted).toEqual([])
  })

  it('shows the same page when nothing was shared at all', async () => {
    await share('')
    await expect.element(page.getByTestId('share-no-link')).toBeVisible()
  })

  it('asks the reader to open Folio once when a share reached the server, and nothing else', async () => {
    await share('?problem=no-worker')
    await expect.element(page.getByText('Open Folio once, then share again.')).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Open Folio' })).toHaveAttribute('href', '/library')
    expect(page.getByTestId('share-no-link').query()).toBeNull()
    expect(page.getByText(/What was shared had neither/).query()).toBeNull()
  })
})

/** The share page's two states: what was shared had no link, and a share reached the server. */
const SHARE_STATES: [string, string][] = [
  ['with nothing to save', '?title=A+quote&text=It+is+a+truth+universally+acknowledged'],
  ['after a share reached the server', '?problem=no-worker'],
]

describe('the share page’s text', () => {
  it.each(SHARE_STATES)('reads in English as it did before translation: %s', async (_state, query) => {
    const router = await share(query)
    await expect.element(page.getByTestId('share-title')).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(SHARE_STATES)('leaves no English in the pseudo-locale: %s', async (_state, query) => {
    const router = await share(query, 'en-XA')
    await expect.element(page.getByTestId('share-title')).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
