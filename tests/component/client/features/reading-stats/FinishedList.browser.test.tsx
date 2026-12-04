import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { FinishedList } from '~/client/features/reading-stats/FinishedList'
import type { FinishedBook } from '~/shared/reading-stats/contract'
import { mountAt } from '../../../../support/client/router'

const book = (slug: string, reads: number): FinishedBook => ({
  book: slug,
  title: `Title of ${slug}`,
  href: `/library/s/${slug}`,
  finishedAt: new Date(new Date().getFullYear(), 0, 15, 12).toISOString(),
  reads,
})

describe('FinishedList', () => {
  it('says how many times a book was read under its date, only for a book read more than once', async () => {
    await mountAt('/account/stats', <FinishedList books={[book('emma', 2), book('persuasion', 1)]} thisYear={2} />)
    const rows = page.getByTestId('stats-finished-book')
    await expect.element(rows.nth(0).getByText('Finished 15 January')).toBeVisible()
    await expect.element(rows.nth(0).getByText('Read 2 times')).toBeVisible()
    await expect.element(rows.nth(1).getByText('Finished 15 January')).toBeVisible()
    expect(
      rows
        .nth(1)
        .getByText(/^Read \d+ times$/)
        .elements(),
    ).toHaveLength(0)
  })
})
