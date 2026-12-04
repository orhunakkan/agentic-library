import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { YearReviewPage } from '~/client/features/reading-stats/YearReviewPage'
import type { YearBook, YearReview } from '~/shared/reading-stats/year-review'
import { mountAt } from '../../../../support/client/router'

const book = (slug: string, fields: Partial<YearBook> = {}): YearBook => ({
  book: slug,
  title: `Title of ${slug}`,
  author: 'Jane Austen',
  href: `/library/s/${slug}`,
  finishedAt: '2025-03-15T12:00:00.000Z',
  reread: false,
  ...fields,
})

const review = (fields: Partial<YearReview> = {}): YearReview => ({
  year: 2025,
  complete: true,
  readingSeconds: 7_200,
  listeningSeconds: 1_800,
  daysRead: 142,
  longestRun: 23,
  busiestMonth: { month: 3, seconds: 5_400 },
  finished: [book('emma'), book('persuasion', { href: null, title: 'A book no longer in the library', author: '' })],
  highlights: 318,
  mostHighlighted: { book: 'emma', title: 'Title of emma', href: '/library/s/emma', count: 40 },
  ...fields,
})

const EMPTY: YearReview = {
  year: 2026,
  complete: false,
  readingSeconds: 0,
  listeningSeconds: 0,
  daysRead: 0,
  longestRun: 0,
  busiestMonth: null,
  finished: [],
  highlights: 0,
  mostHighlighted: null,
}

const mountReview = (data: YearReview, years = [2026, 2025, 2024]) =>
  mountAt(`/account/stats/year/${data.year}`, <YearReviewPage data={{ state: 'ready', review: data, years }} />)

/** The value of the stat row with this key, as its text reads. */
const statValue = (key: string) =>
  page
    .getByTestId('year-review-stat')
    .elements()
    .find((row) => row.getAttribute('data-key') === key)
    ?.querySelector('dd')?.textContent

describe('YearReviewPage', () => {
  it('titles a finished year in reading', async () => {
    await mountReview(review())
    await expect.element(page.getByTestId('year-review-title')).toHaveTextContent('Your 2025 in reading')
  })

  it('titles a year still running so far', async () => {
    await mountReview({ ...EMPTY, readingSeconds: 600, daysRead: 1, longestRun: 1 })
    await expect.element(page.getByTestId('year-review-title')).toHaveTextContent('Your 2026 so far')
  })

  it('shows each of the year’s numbers in its own row', async () => {
    await mountReview(review())
    await expect.element(page.getByTestId('year-review-title')).toBeVisible()
    const keys = page
      .getByTestId('year-review-stat')
      .elements()
      .map((row) => row.getAttribute('data-key'))
    expect(keys).toEqual(['time', 'days', 'run', 'month', 'finished', 'highlights', 'most'])
    expect(statValue('time')).toBe('2 h 30 minReading 2 h · Listening 30 min')
    expect(statValue('days')).toBe('142 days')
    expect(statValue('run')).toBe('23 days in a row')
    expect(statValue('month')).toBe('Most in March')
    expect(statValue('finished')).toBe('2 books')
    expect(statValue('highlights')).toBe('318')
    expect(statValue('most')).toBe('Title of emma40 highlights')
    await expect
      .element(page.getByRole('link', { name: 'Title of emma' }).first())
      .toHaveAttribute('href', '/library/s/emma')
  })

  it('notes re-reads in the books finished, and marks each re-read in the list', async () => {
    await mountReview(
      review({ finished: [book('emma'), book('emma', { reread: true }), book('dune', { reread: true })] }),
    )
    await expect.element(page.getByTestId('year-review-title')).toBeVisible()
    expect(statValue('finished')).toBe('3 books (2 re-reads)')
    const books = page.getByTestId('year-review-book')
    await expect.element(books.nth(1).getByText('Read again', { exact: true })).toBeVisible()
    expect(books.nth(0).getByText('Read again').elements()).toHaveLength(0)
  })

  it('lists the books finished with author and date, linking those still in the library', async () => {
    await mountReview(review())
    const books = page.getByTestId('year-review-book')
    await expect.element(books.nth(1)).toBeVisible()
    expect(books.elements()).toHaveLength(2)
    await expect
      .element(books.nth(0).getByRole('link', { name: 'Title of emma' }))
      .toHaveAttribute('href', '/library/s/emma')
    await expect.element(books.nth(0).getByText('Jane Austen', { exact: true })).toBeVisible()
    await expect.element(books.nth(0).getByText('Finished 15 March', { exact: true })).toBeVisible()
    await expect.element(books.nth(1).getByText('A book no longer in the library', { exact: true })).toBeVisible()
    expect(books.nth(1).getByRole('link').elements()).toHaveLength(0)
  })

  it('links to the reader’s other years, not this one', async () => {
    await mountReview(review())
    const years = page.getByTestId('year-review-year')
    await expect.element(years.nth(0)).toBeVisible()
    expect(years.elements().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['2026', '/account/stats/year/2026'],
      ['2024', '/account/stats/year/2024'],
    ])
  })

  it('says a year with nothing has nothing yet, without numbers or books', async () => {
    await mountReview(EMPTY, [2026])
    await expect
      .element(page.getByTestId('year-review-empty'))
      .toHaveTextContent('Nothing read in 2026 yet. Time you spend reading while signed in shows here.')
    expect(page.getByTestId('year-review-stat').elements()).toHaveLength(0)
    expect(page.getByTestId('year-review-book').elements()).toHaveLength(0)
    expect(page.getByTestId('year-review-year').elements()).toHaveLength(0)
  })

  it('says the review can’t be loaded when unavailable', async () => {
    await mountAt('/account/stats/year/2026', <YearReviewPage data={{ state: 'unavailable' }} />)
    await expect.element(page.getByTestId('year-review-unavailable')).toBeVisible()
  })
})
