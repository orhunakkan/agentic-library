import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { DailyReviewSummary } from '~/shared/daily-review/contract'

const server = vi.hoisted(() => ({ getDailyReviewSummary: vi.fn<() => Promise<DailyReviewSummary>>() }))
vi.mock('~/server/account-functions', () => server)

import { DailyReviewCard } from '~/client/features/daily-review/DailyReviewCard'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountAt } from '../../../../support/client/router'

const card = page.getByTestId('library-daily-review')

beforeEach(() => {
  server.getDailyReviewSummary.mockReset()
})

const mount = () => mountAt('/library', <DailyReviewCard />, { viewer: { username: 'ada' } })

describe('DailyReviewCard', () => {
  it('says how many highlights are left today, and links to the review', async () => {
    server.getDailyReviewSummary.mockResolvedValue({ state: 'ready', left: 3, total: 5 })
    await mount()
    await expect.element(card).toHaveAttribute('href', '/account/review')
    await expect.element(card.getByRole('heading', { level: 2, name: 'Daily review' })).toBeVisible()
    await expect
      .element(page.getByTestId('library-daily-review-left'))
      .toHaveTextContent('3 highlights to look back on')
    await expectNoAxeViolations()
  })

  it('says one highlight in the singular', async () => {
    server.getDailyReviewSummary.mockResolvedValue({ state: 'ready', left: 1, total: 5 })
    await mount()
    await expect.element(page.getByTestId('library-daily-review-left')).toHaveTextContent('1 highlight to look back on')
  })

  it('says the day is done when none are left', async () => {
    server.getDailyReviewSummary.mockResolvedValue({ state: 'ready', left: 0, total: 5 })
    await mount()
    await expect.element(page.getByTestId('library-daily-review-left')).toHaveTextContent('Today’s review is done')
  })

  it('shows nothing when hidden', async () => {
    server.getDailyReviewSummary.mockResolvedValue({ state: 'hidden' })
    await mount()
    await expect.poll(() => server.getDailyReviewSummary.mock.calls.length).toBe(1)
    await expect.element(card).not.toBeInTheDocument()
  })

  it('shows nothing when the summary fails', async () => {
    server.getDailyReviewSummary.mockRejectedValue(new Error('offline'))
    await mount()
    await expect.poll(() => server.getDailyReviewSummary.mock.calls.length).toBe(1)
    await expect.element(card).not.toBeInTheDocument()
  })
})
