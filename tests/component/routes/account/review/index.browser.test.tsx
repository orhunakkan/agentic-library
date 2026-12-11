import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/review/index'
import type { DailyReviewItem, DailyReviewState } from '~/shared/daily-review/contract'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getDailyReview: vi.fn<() => Promise<DailyReviewState>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the forms' POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/daily-review/actions', () => ({ handleDailyReviewForm: vi.fn() }))

beforeEach(() => {
  server.getDailyReview.mockReset()
  server.getDailyReview.mockResolvedValue({ state: 'ready', day: '2026-12-08', size: 5, items: [] })
})

const open = (query = '') =>
  mountRoute(
    Route,
    '/account/review/',
    { sourceUrl: null },
    { url: `/account/review${query}`, context: { viewer: { username: 'ada' } } },
  )

describe('the Daily review page', () => {
  it('shows the day the server answers', async () => {
    await open()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Daily review' })).toBeVisible()
    await expect.element(page.getByTestId('daily-review-empty')).toBeVisible()
    await expect.element(page.getByTestId('daily-review-saved')).not.toBeInTheDocument()
  })

  it('says a new size was saved', async () => {
    await open('?status=size')
    await expect.element(page.getByTestId('daily-review-saved')).toHaveTextContent('Highlights a day saved.')
  })

  it('says why a form wasn’t saved', async () => {
    await open('?error=missing')
    await expect
      .element(page.getByTestId('daily-review-error'))
      .toHaveTextContent(
        'That highlight isn’t in today’s review any more. It may have been deleted, or a new day has begun.',
      )
  })

  it('shows nothing for an error it doesn’t know', async () => {
    await open('?error=nope&status=other')
    await expect.element(page.getByTestId('daily-review-empty')).toBeVisible()
    await expect.element(page.getByTestId('daily-review-error')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('daily-review-saved')).not.toBeInTheDocument()
  })
})

/** A highlight with accented text, so no data reads as English. */
const item = (id: string, over: Partial<DailyReviewItem> = {}): DailyReviewItem => ({
  id,
  text: `Ƥáśśáĝé ${id}`,
  note: null,
  color: 'yellow',
  book: { slug: 'emma', title: 'Éḿḿá', author: 'Јáñé Áúśţéñ' },
  href: `/read/emma/chapter-1/1#highlight-${id}`,
  label: 'Ch. 1 · p. 1',
  done: false,
  ...over,
})

const ready = (items: DailyReviewItem[], size = 5): DailyReviewState => ({
  state: 'ready',
  day: '2026-12-08',
  size,
  items,
})

const TEXT_STATES: [state: string, query: string, answer: DailyReviewState][] = [
  [
    'a highlight to review',
    '',
    ready([item('h1', { done: true }), item('h2', { note: 'Śĥáŕƥ.', color: 'green', label: 'p. 12' }), item('h3')]),
  ],
  [
    'a highlight with no place or author',
    '',
    ready([item('h1', { href: null, label: null, book: { slug: 'x', title: '', author: '' } })]),
  ],
  ['the day done', '', ready([item('h1', { done: true })])],
  ['nothing highlighted', '', ready([])],
  ['review off', '', ready([item('h1')], 0)],
  ['unavailable', '', { state: 'unavailable' }],
  ['size saved', '?status=size', ready([])],
  ...['invalid', 'missing', 'unavailable'].map((error): [string, string, DailyReviewState] => [
    `error ${error}`,
    `?error=${error}`,
    ready([]),
  ]),
]

describe('the Daily review page’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, query, answer) => {
    server.getDailyReview.mockResolvedValue(answer)
    const router = await open(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it('reads in English as it did before translation: a save that failed', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }))
    server.getDailyReview.mockResolvedValue(ready([item('h1')]))
    const router = await open()
    await page.getByTestId('daily-review-keep').click()
    await expect.element(page.getByTestId('daily-review-failed')).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })
})

describe('the Daily review page in the pseudo-locale', () => {
  const openPseudo = (query = '') =>
    mountRoute(
      Route,
      '/account/review/',
      { sourceUrl: null },
      { url: `/account/review${query}`, context: { viewer: { username: 'ádá' }, locale: 'en-XA' } },
    )

  it.each(TEXT_STATES)('leaves no English: %s', async (_state, query, answer) => {
    server.getDailyReview.mockResolvedValue(answer)
    const router = await openPseudo(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })

  it('leaves no English: a save that failed', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }))
    server.getDailyReview.mockResolvedValue(ready([item('h1')]))
    await openPseudo()
    await page.getByTestId('daily-review-keep').click()
    await expect.element(page.getByTestId('daily-review-failed')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
