import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/review/index'
import type { DailyReviewState } from '~/shared/daily-review/contract'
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
