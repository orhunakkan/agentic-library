import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

vi.mock('~/client/features/reading-stats/reading-time', () => ({ flushReadingTime: () => Promise.resolve(false) }))

import { StatsPage } from '~/client/features/reading-stats/StatsPage'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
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
  yearGoal: { year: 2026, books: { done: 7, goal: 24, met: false, ahead: -2 }, hours: null },
  books: [],
  sessions: [],
  unsplitBefore: null,
})

/** A reader with time this year: two books, one of them gone from the library, and two sessions. */
const withTime = (fields: Partial<Ready> = {}): Ready => ({
  ...stats([2026]),
  hasAny: true,
  books: [
    {
      book: 'emma',
      title: 'Emma',
      href: '/library/s/emma',
      readingSeconds: 3600,
      listeningSeconds: 1800,
      sessions: 4,
      lastDay: '2026-12-02',
    },
    {
      book: 'a-book-no-longer-here',
      title: 'A book no longer in the library',
      href: null,
      readingSeconds: 1350,
      listeningSeconds: 0,
      sessions: 1,
      lastDay: '2026-11-20',
    },
  ],
  sessions: [
    {
      book: 'emma',
      title: 'Emma',
      href: '/library/s/emma',
      kind: 'reading',
      startedAt: '2026-12-02T18:30:00.000Z',
      seconds: 1800,
      wordsPerMinute: 250,
    },
    {
      book: null,
      title: null,
      href: null,
      kind: 'listening',
      startedAt: '2026-12-01T07:05:00.000Z',
      seconds: 3720,
      wordsPerMinute: null,
    },
  ],
  unsplitBefore: '2026-12-04',
  ...fields,
})

/** The page as the router hands it new data after midnight on 31 December, with the form left in place. */
function AcrossMidnight() {
  const lastYear = stats([2026])
  const [data, setData] = useState(lastYear)
  const newYear: Ready = { ...lastYear, today: '2027-01-01', yearGoal: { year: 2027, books: null, hours: null } }
  return (
    <>
      <button type="button" onClick={() => setData(newYear)}>
        Midnight
      </button>
      <StatsPage data={data} />
    </>
  )
}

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

  it('puts the daily goal first under Goals, then this year’s goals', async () => {
    await mountAt('/account/stats', <StatsPage data={stats([2026])} />)
    const goals = page.getByRole('region', { name: 'Goals' })
    await expect.element(goals).toBeVisible()
    const fields = goals.getByRole('combobox').or(goals.getByRole('spinbutton'))
    expect(fields.elements().map((field) => field.id)).toEqual(['stats-goal', 'stats-year-books', 'stats-year-hours'])
    await expect.element(goals.getByTestId('stats-year-books-progress')).toBeVisible()
    expect(page.getByRole('heading', { name: 'Daily goal' }).elements()).toHaveLength(0)
  })

  it('asks afresh for a new year’s goals when the page’s data turns to the new year', async () => {
    await mountAt('/account/stats', <AcrossMidnight />)
    await expect.element(page.getByLabelText('Books to finish in 2026')).toHaveValue(24)
    await page.getByRole('button', { name: 'Midnight' }).click()
    await expect.element(page.getByLabelText('Books to finish in 2027')).toHaveValue(null)
  })

  it('lists this year’s time by book after the totals, each bar against the first book’s', async () => {
    await mountAt('/account/stats', <StatsPage data={withTime()} />)
    const section = page.getByRole('region', { name: 'Time by book' })
    await expect.element(section).toBeVisible()
    const rows = page.getByTestId('stats-book-time')
    expect(rows.elements().map((row) => row.dataset.key)).toEqual(['emma', 'a-book-no-longer-here'])
    const emma = rows.nth(0)
    await expect.element(emma.getByRole('link', { name: 'Emma' })).toHaveAttribute('href', '/library/s/emma')
    await expect.element(emma.getByTestId('stats-book-time-total')).toHaveTextContent('1 h 30 min')
    await expect
      .element(emma.getByTestId('stats-book-time-line'))
      .toHaveTextContent('4 sessions · last read 2 December')
    const gone = rows.nth(1)
    expect(gone.getByRole('link').elements()).toHaveLength(0)
    expect(gone.element().textContent).toContain('A book no longer in the library')
    const bars = page.getByTestId('stats-book-time-bar').elements() as HTMLElement[]
    expect(bars.map((bar) => bar.style.width)).toEqual(['100%', '25%'])
    await expect
      .element(page.getByTestId('stats-book-time-note'))
      .toHaveTextContent('Time from before 4 December 2026 isn’t split by book.')
    const headings = page
      .getByRole('heading', { level: 2 })
      .elements()
      .map((heading) => heading.textContent)
    expect(headings.slice(headings.indexOf('Totals'), headings.indexOf('Totals') + 3)).toEqual([
      'Totals',
      'Time by book',
      'Recent sessions',
    ])
  })

  it('leaves the note out once this year’s time is all split by book, and says when no book has time', async () => {
    await mountAt('/account/stats', <StatsPage data={withTime({ unsplitBefore: null })} />)
    await expect.element(page.getByTestId('stats-book-time').first()).toBeVisible()
    expect(page.getByTestId('stats-book-time-note').elements()).toHaveLength(0)
    await mountAt('/account/stats', <StatsPage data={withTime({ books: [], sessions: [] })} />)
    await expect
      .element(page.getByTestId('stats-book-time-empty'))
      .toHaveTextContent('No time on a book this year yet.')
    await expect
      .element(page.getByTestId('stats-sessions-empty'))
      .toHaveTextContent('Your sessions show here from the next time you read or listen.')
  })

  it('lists the recent sessions with when each started, its book, its kind, its time and its speed', async () => {
    await mountAt('/account/stats', <StatsPage data={withTime()} />)
    const rows = page.getByTestId('stats-session')
    await expect.element(rows.first()).toBeVisible()
    expect(rows.elements()).toHaveLength(2)
    const [reading, listening] = [rows.nth(0), rows.nth(1)]
    await expect.element(reading.getByRole('link', { name: 'Emma' })).toHaveAttribute('href', '/library/s/emma')
    expect(reading.element().querySelector('time')?.getAttribute('datetime')).toBe('2026-12-02T18:30:00.000Z')
    await expect.element(reading.getByTestId('stats-session-kind')).toHaveTextContent('Reading · 30 min')
    await expect.element(reading.getByTestId('stats-session-speed')).toHaveTextContent('250 words a minute')
    await expect.element(listening.getByTestId('stats-session-book')).toHaveTextContent('A book')
    await expect.element(listening.getByTestId('stats-session-kind')).toHaveTextContent('Listening · 1 h 2 min')
    expect(listening.getByTestId('stats-session-speed').elements()).toHaveLength(0)
    await expectNoAxeViolations()
  })

  it('links to this year only when the reader has no earlier year', async () => {
    await mountAt('/account/stats', <StatsPage data={stats([2026])} />)
    await expect.element(page.getByTestId('stats-year-review')).toBeVisible()
    expect(page.getByTestId('stats-year-review-year').elements()).toHaveLength(0)
  })
})
