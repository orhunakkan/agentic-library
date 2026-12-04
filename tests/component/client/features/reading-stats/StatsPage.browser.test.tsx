import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

vi.mock('~/client/features/reading-stats/reading-time', () => ({ flushReadingTime: () => Promise.resolve(false) }))

import { StatsPage } from '~/client/features/reading-stats/StatsPage'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { mountAt } from '../../../../support/client/router'

type Ready = Extract<ReadingStatsState, { state: 'ready' }>

const none = { reading: 0, listening: 0 }

const stats = (years: number[]): Ready => ({
  state: 'ready',
  today: '2026-12-04',
  goalMinutes: 15,
  todaySeconds: 0,
  current: 0,
  best: 0,
  todayMet: false,
  toKeepSeconds: 900,
  week: [],
  totals: { week: none, month: none, year: none, all: none },
  finished: [],
  finishedThisYear: 0,
  hasAny: false,
  years,
})

describe('StatsPage', () => {
  it('links to this year’s review after the books finished, and to earlier years with data', async () => {
    await mountAt('/account/stats', <StatsPage data={stats([2026, 2024, 2023])} />)
    const section = page.getByRole('region', { name: 'Year in review' })
    await expect.element(section).toBeVisible()
    await expect.element(page.getByTestId('stats-year-review')).toHaveTextContent('See your 2026 in reading')
    await expect.element(page.getByTestId('stats-year-review')).toHaveAttribute('href', '/account/stats/year/2026')
    const earlier = page.getByTestId('stats-year-review-year')
    expect(earlier.elements().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['2024', '/account/stats/year/2024'],
      ['2023', '/account/stats/year/2023'],
    ])
    const headings = page
      .getByRole('heading', { level: 2 })
      .elements()
      .map((heading) => heading.textContent)
    expect(headings.slice(-2)).toEqual(['Books finished', 'Year in review'])
  })

  it('links to this year only when the reader has no earlier year', async () => {
    await mountAt('/account/stats', <StatsPage data={stats([2026])} />)
    await expect.element(page.getByTestId('stats-year-review')).toBeVisible()
    expect(page.getByTestId('stats-year-review-year').elements()).toHaveLength(0)
  })
})
