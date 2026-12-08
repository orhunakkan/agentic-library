import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

vi.mock('~/client/features/reading-stats/reading-time', () => ({ flushReadingTime: () => Promise.resolve(false) }))

import { StatsPage } from '~/client/features/reading-stats/StatsPage'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { addDays } from '~/shared/reading-stats/days'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountAt } from '../../../../support/client/router'

type Ready = Extract<ReadingStatsState, { state: 'ready' }>

const none = { reading: 0, listening: 0 }

const stats = (years: number[]): Ready => ({
  state: 'ready',
  today: '2026-12-04',
  zone: 'UTC',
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
  calendar: [],
  books: [],
  sessions: [],
  unsplitBefore: null,
  speed: null,
})

/** The last year's calendar up to Friday 4 December 2026, with no time but on the days given, against a 20-minute goal. */
function calendarWith(seconds: Record<string, number>): Ready['calendar'] {
  const first = '2025-11-30'
  return Array.from({ length: 52 * 7 + 6 }, (_, i) => {
    const day = addDays(first, i)
    const time = seconds[day] ?? 0
    return { day, seconds: time, goalMinutes: 20, met: time >= 1200 }
  })
}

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
      id: '00000000-0000-4000-8000-000000000001',
      book: 'emma',
      title: 'Emma',
      href: '/library/s/emma',
      kind: 'reading',
      startedAt: '2026-12-02T18:30:00.000Z',
      seconds: 1800,
      wordsPerMinute: 250,
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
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

  it('shades the last year’s days against each day’s goal after the last 7 days, newest on the right', async () => {
    const calendar = calendarWith({ '2026-12-01': 300, '2026-12-02': 900, '2026-12-03': 1200, '2026-12-04': 2400 })
    await mountAt(
      '/account/stats',
      <div style={{ width: 320 }}>
        <StatsPage data={withTime({ calendar })} />
      </div>,
    )
    const section = page.getByRole('region', { name: 'The last year' })
    await expect.element(section).toBeVisible()
    const cells = page.getByTestId('stats-calendar-day').elements() as HTMLElement[]
    expect(cells).toHaveLength(calendar.length)
    expect(cells.slice(-5).map((cell) => [cell.dataset.key, cell.dataset.level])).toEqual([
      ['2026-11-30', '0'],
      ['2026-12-01', '1'],
      ['2026-12-02', '2'],
      ['2026-12-03', '3'],
      ['2026-12-04', '4'],
    ])
    expect(page.getByTestId('stats-calendar-grid').element().getAttribute('aria-hidden')).toBe('true')
    const box = page.getByRole('region', { name: 'The last year, day by day' }).element() as HTMLElement
    await expect.poll(() => box.scrollLeft).toBeGreaterThan(0)
    expect(box.scrollLeft + box.clientWidth).toBeGreaterThanOrEqual(box.scrollWidth - 1)
    expect(box.tabIndex).toBe(0)
    expect(box.querySelector('[aria-hidden="true"]')).toBe(page.getByTestId('stats-calendar-grid').element())
    const headings = page
      .getByRole('heading', { level: 2 })
      .elements()
      .map((heading) => heading.textContent)
    expect(headings.slice(headings.indexOf('The last 7 days'), headings.indexOf('The last 7 days') + 2)).toEqual([
      'The last 7 days',
      'The last year',
    ])
  })

  it('tells screen readers each month’s days and time in a table', async () => {
    const calendar = calendarWith({ '2026-03-02': 3600, '2026-03-03': 1200, '2026-12-04': 600 })
    await mountAt('/account/stats', <StatsPage data={withTime({ calendar })} />)
    const table = page.getByRole('table', { name: 'Your reading by month, the last year' })
    await expect.element(table).toBeInTheDocument()
    const rows = table.getByTestId('stats-calendar-month').elements()
    expect(rows).toHaveLength(14)
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toContainEqual([
      'March 2026',
      '2 days, 1 h 20 min',
    ])
    expect([...(rows[0]?.children ?? [])].map((cell) => cell.textContent)).toEqual(['November 2025', '0 days, 0 min'])
    expect([...(rows.at(-1)?.children ?? [])].map((cell) => cell.textContent)).toEqual([
      'December 2026',
      '1 day, 10 min',
    ])
    await expectNoAxeViolations()
  })

  it('ends the totals with the reading speed', async () => {
    await mountAt('/account/stats', <StatsPage data={withTime({ speed: { wordsPerMinute: 245, days: 90 } })} />)
    const totals = page.getByRole('region', { name: 'Totals' })
    await expect.element(totals.getByTestId('stats-speed')).toBeVisible()
    const rows = totals.getByRole('term').elements()
    expect(rows.at(-1)?.textContent).toBe('Reading speed')
    await expect
      .element(totals.getByTestId('stats-speed-line'))
      .toHaveTextContent('About 245 words a minute, over the last 90 days')
  })

  it('asks for a few pages before there is a reading speed', async () => {
    await mountAt('/account/stats', <StatsPage data={withTime()} />)
    await expect.element(page.getByTestId('stats-speed-line')).toHaveTextContent('Read a few pages to see your speed.')
  })

  it('gives a session’s start in the reader’s zone, as the server renders it, whatever the browser’s zone', async () => {
    await mountAt('/account/stats', <StatsPage data={withTime({ zone: 'Pacific/Kiritimati' })} />)
    const started = page.getByTestId('stats-session').nth(0).element().querySelector('time')
    expect(started?.textContent).toBe('3 Dec 2026, 08:30')
  })

  it('links to this year only when the reader has no earlier year', async () => {
    await mountAt('/account/stats', <StatsPage data={stats([2026])} />)
    await expect.element(page.getByTestId('stats-year-review')).toBeVisible()
    expect(page.getByTestId('stats-year-review-year').elements()).toHaveLength(0)
  })
})
