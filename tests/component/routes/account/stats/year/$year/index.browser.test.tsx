import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

const sharing = vi.hoisted(() => ({ can: true, result: 'failed' as 'shared' | 'failed' }))
vi.mock('~/client/lib/share-file', () => ({
  canShareImage: () => sharing.can,
  shareImage: async () => sharing.result,
}))

import { Route } from '~/routes/account/stats/year/$year/index'
import type { YearBook, YearReview, YearReviewState } from '~/shared/reading-stats/year-review'
import { pageTitle, untranslatedWords, visibleText } from '../../../../../../support/client/i18n'
import { pageText } from '../../../../../../support/client/page-text'
import { mountRoute } from '../../../../../../support/client/router'

const server = vi.hoisted(() => ({ getYearReview: vi.fn<() => Promise<YearReviewState>>() }))
vi.mock('~/server/account-functions', () => server)

beforeEach(() => {
  sharing.can = true
})

/** Books with accented titles, so no data reads as English. */
const book = (slug: string, fields: Partial<YearBook> = {}): YearBook => ({
  book: slug,
  title: `Ţíţļé ${slug}`,
  author: 'Јáñé Áúśţéñ',
  href: `/library/s/${slug}`,
  finishedAt: '2025-03-15T12:00:00.000Z',
  reread: false,
  ...fields,
})

const FULL: YearReview = {
  year: 2025,
  complete: true,
  readingSeconds: 7_200,
  listeningSeconds: 1_800,
  daysRead: 142,
  longestRun: 23,
  busiestMonth: { month: 3, seconds: 5_400 },
  finished: [
    book('éḿḿá'),
    book('ƥéŕśúáśíóñ', { href: null, author: '', reread: true, finishedAt: '2025-11-02T12:00:00.000Z' }),
  ],
  highlights: 1318,
  mostHighlighted: { book: 'emma', title: 'Éḿḿá', href: '/library/s/emma', count: 40 },
}

const ONES: YearReview = {
  ...FULL,
  year: 2026,
  complete: false,
  readingSeconds: 60,
  listeningSeconds: 0,
  daysRead: 1,
  longestRun: 1,
  busiestMonth: null,
  finished: [book('éḿḿá', { reread: true, finishedAt: '2026-01-02T12:00:00.000Z' })],
  highlights: 1,
  mostHighlighted: { book: 'emma', title: 'Éḿḿá', href: null, count: 1 },
}

const EMPTY: YearReview = {
  ...FULL,
  readingSeconds: 0,
  listeningSeconds: 0,
  daysRead: 0,
  longestRun: 0,
  busiestMonth: null,
  finished: [],
  highlights: 0,
  mostHighlighted: null,
}

const open = (year: number) =>
  mountRoute(
    Route,
    '/account/stats/year/$year/',
    { sourceUrl: null },
    { url: `/account/stats/year/${year}`, context: { viewer: { username: 'ádá' } } },
  )

const TEXT_STATES: [state: string, answer: YearReviewState][] = [
  ['a finished year', { state: 'ready', review: FULL, years: [2026, 2025, 2024] }],
  ['a year so far, ones', { state: 'ready', review: ONES, years: [2026] }],
  ['an empty finished year', { state: 'ready', review: EMPTY, years: [2026, 2025] }],
  ['an empty year so far', { state: 'ready', review: { ...EMPTY, year: 2026, complete: false }, years: [2026] }],
  [
    'time but no books or highlights',
    { state: 'ready', review: { ...EMPTY, readingSeconds: 7200, daysRead: 2, longestRun: 2 }, years: [2025] },
  ],
  ['unavailable', { state: 'unavailable' }],
]

describe('the year in review’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, answer) => {
    server.getYearReview.mockResolvedValue(answer)
    const router = await open(answer.state === 'ready' ? answer.review.year : 2025)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it('reads in English as it did before translation: without covers, after a share that failed', async () => {
    server.getYearReview.mockResolvedValue({ state: 'ready', review: FULL, years: [2025] })
    const router = await open(2025)
    await page.getByTestId('year-review-titles').click()
    await page.getByTestId('year-review-share').click()
    await expect.element(page.getByTestId('year-review-share-error')).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })
})

describe('the year in review in the pseudo-locale', () => {
  const openPseudo = (year: number) =>
    mountRoute(
      Route,
      '/account/stats/year/$year/',
      { sourceUrl: null },
      { url: `/account/stats/year/${year}`, context: { viewer: { username: 'ádá' }, locale: 'en-XA' } },
    )

  it.each(TEXT_STATES)('leaves no English: %s', async (_state, answer) => {
    server.getYearReview.mockResolvedValue(answer)
    const router = await openPseudo(answer.state === 'ready' ? answer.review.year : 2025)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })

  it('leaves no English: without covers, after a share that failed', async () => {
    server.getYearReview.mockResolvedValue({ state: 'ready', review: FULL, years: [2025] })
    await openPseudo(2025)
    await page.getByTestId('year-review-titles').click()
    await page.getByTestId('year-review-share').click()
    await expect.element(page.getByTestId('year-review-share-error')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
