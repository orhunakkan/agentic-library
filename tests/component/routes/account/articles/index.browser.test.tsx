import '~/client/styles/app.css'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { SaveOutcome } from '~/client/features/articles/article-save'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { Route } from '~/routes/account/articles/index'
import type { ArticlesState, ArticleView } from '~/shared/articles/contract'
import { privateBookSlug } from '~/shared/content/book-slug'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { QueueState } from '~/shared/listen-queue/contract'
import type { MailItemView } from '~/shared/mail-in/contract'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountRoute } from '../../../../support/client/router'
import { timesAsIso } from '../../../../support/client/text-states'

/** The page's loader, and the listening queue each card's Add to queue button reads. */
const server = vi.hoisted(() => ({
  getArticles: vi.fn<() => Promise<ArticlesState>>(),
  getListenQueue: vi.fn<() => Promise<QueueState>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/articles/actions', () => ({ handleArticlesForm: vi.fn() }))
/** The article saver, which saves each verified newsletter waiting from email; here each fails. */
const saver = vi.hoisted(() => ({ saveArticle: vi.fn<() => Promise<SaveOutcome>>() }))
vi.mock('~/client/features/articles/article-saver', () => ({
  loadSaver: async () => ({ saveArticle: saver.saveArticle, steps: {} }),
}))

/** The moment the page is read at, so each card's “saved … ago” reads the same on every run. */
const NOW = Date.parse('2026-12-09T12:00:00Z')

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  await listenQueue.start(false)
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [] })
  saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** An article saved `hoursAgo` before NOW; the title and site are accented, as data stays as it is in every language. */
function article(id: string, hoursAgo: number, more: Partial<ArticleView> = {}): ArticleView {
  return {
    id,
    title: `Ŕéàđíñĝ ŝłóŵłý ${id.slice(0, 1)}`,
    site: 'ñéŵŝ.éxàmṕłé',
    url: `https://news.example/${id}`,
    words: 900,
    savedAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    readHref: `/read/${privateBookSlug(id)}/chapter-1`,
    archivedAt: null,
    read: 'unread',
    language: 'en',
    summary: null,
    summaryState: null,
    suggestedShelves: [],
    filedShelves: [],
    ...more,
  }
}

const ARTICLES = [
  article('1a7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 0, { read: 'started' }),
  article('2b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 1),
  article('3c7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 50, { read: 'read' }),
  article('4d7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 30, { archivedAt: '2026-12-08T09:00:00Z', read: 'read' }),
  article('5e7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 1 / 30, { archivedAt: '2026-12-09T09:00:00Z' }),
]

/** A newsletter waiting from email; its subject and sender are accented, as they are data. */
const newsletter = (id: string, senderVerified: boolean, subject = 'Ìŝŝúé ƒóŕţý-ţŵó'): MailItemView => ({
  id,
  kind: 'newsletter',
  subject,
  sender: { name: senderVerified ? 'Ţĥé Ŵééķłý' : '', address: 'éðíţóŕ@ŵééķłý.éxàmṕłé' },
  senderVerified,
  receivedAt: '2026-12-09T09:00:00.000Z',
  bytes: 1200,
  fileName: null,
})

const ready = (more: Partial<Extract<ArticlesState, { state: 'ready' }>> = {}): ArticlesState => ({
  state: 'ready',
  articles: [],
  max: 500,
  limits: DEFAULT_LIMITS,
  testHosts: [],
  imageBytesUsed: 0,
  mail: null,
  mailWaiting: [],
  summary: { on: false, answers: { provider: 'compatible', model: 'łłàḿà' }, filing: false },
  ...more,
})

/**
 * Every state the page shows, for its text in English and in the pseudo-locale: the address of the search, and what
 * the loader answers.
 */
const STATES: [string, string, ArticlesState][] = [
  ['an empty inbox, with no email address on this server', '', ready()],
  ['an empty archive', '?view=archive', ready()],
  ['the inbox, with an email address to offer', '', ready({ articles: ARTICLES, mail: { address: null } })],
  [
    'the inbox, with an address and newsletters waiting',
    '',
    ready({
      articles: ARTICLES,
      mail: { address: 'ŕàñðóḿ@íñ.éxàmṕłé' },
      mailWaiting: [
        newsletter('0b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c', true),
        newsletter('1b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c', false),
        newsletter('2b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c', false, ''),
      ],
    }),
  ],
  [
    'the inbox, with summaries in each state and shelves suggested',
    '',
    ready({
      articles: [
        article('1a7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 0, {
          summary: 'Ŵĥàţ íţ ŝàýŝ.',
          suggestedShelves: [
            { name: 'Ĥíŝţóŕý', isNew: false },
            { name: 'Ţéà', isNew: true },
          ],
        }),
        article('2b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 1, { summaryState: 'pending' }),
        article('3c7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 2, { summaryState: 'failed' }),
        article('4d7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 3, { summaryState: 'no_key' }),
        article('5e7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 4, { summaryState: 'limited' }),
      ],
      summary: { on: true, answers: { provider: 'anthropic', model: 'claude-sonnet-5-5' }, filing: false },
    }),
  ],
  [
    'the inbox, with filing on and an article on two shelves',
    '',
    ready({
      articles: [
        article('1a7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', 0, {
          filedShelves: [
            { id: '6f7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', name: 'Ĥíŝţóŕý' },
            { id: '7a7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d', name: 'Ţŕàðé' },
          ],
        }),
      ],
      summary: { on: true, answers: { provider: 'anthropic', model: 'claude-sonnet-5-5' }, filing: true },
    }),
  ],
  ['the inbox, with no key to summarise with', '', ready({ summary: { on: false, answers: null, filing: false } })],
  ['the archive', '?view=archive', ready({ articles: ARTICLES })],
  ['one article allowed', '', ready({ max: 1 })],
  ...[
    'deleted',
    'archived',
    'unarchived',
    'read',
    'unread',
    'mail-on',
    'mail-new',
    'mail-off',
    'summary-on',
    'summary-off',
    'summarising',
    'summarised',
    'shelved',
    'shelves-dismissed',
    'file-on',
    'file-off',
    'unshelved',
  ].map((status): [string, string, ArticlesState] => [`after ${status}`, `?status=${status}`, ready()]),
  ...[
    'missing',
    'invalid',
    'unavailable',
    'no_key',
    'limit-shelves',
    'limit-books',
    'smart-shelf',
    'not-suggested',
    'summaries-off',
    'not-filed',
  ].map((error): [string, string, ArticlesState] => [`after the error ${error}`, `?error=${error}`, ready()]),
  ['signed out', '', { state: 'signed_out' }],
  ['unavailable', '', { state: 'unavailable' }],
]

/**
 * The page's text with each card's saved time, its tooltip, left out: it is in the device's time zone, which a test
 * machine may set to anything.
 */
const textOf = (body: HTMLElement) =>
  visibleText(body).map((text) => text.replace(/^\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}:\d{2}$/, '(the time it was saved)'))

async function openArticles(query: string, state: ArticlesState, locale: TestLocale = 'en') {
  server.getArticles.mockResolvedValue(state)
  const router = await mountRoute(
    Route,
    '/account/articles/',
    { sourceUrl: null },
    { url: `/account/articles${query}`, context: { viewer: { username: 'àðà' }, locale } },
  )
  await expect.element(page.getByTestId('articles-title')).toBeVisible()
  if (state.state === 'ready') {
    if (!query.includes('archive')) await expect.element(page.getByTestId('articles-url')).toBeVisible()
    if (state.articles.length) await expect.element(page.getByTestId('add-to-queue').first()).toBeVisible()
    if (state.mailWaiting.some((item) => item.senderVerified))
      await expect.element(page.getByTestId('mail-item').first()).toBeVisible()
  }
  return router
}

/** Names that stay as they are in every language: the site’s, and a model’s and its maker’s. */
const NAMES = ['Folio', 'Claude', 'Sonnet', 'Anthropic']

describe('the Articles page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, query, state) => {
    const router = await openArticles(query, state)
    expect({ title: pageTitle(router), text: textOf(document.body) }).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, query, state) => {
    const router = await openArticles(query, state, 'en-XA')
    timesAsIso()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], NAMES)).toEqual([])
  })
})
