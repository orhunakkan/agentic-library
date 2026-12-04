import { describe, expect, it } from 'vitest'
import { toStatsState, toSummaryState } from '~/server/reading-stats/view'
import { MAX_DAY_SECONDS, MAX_FINISHED_SHOWN } from '~/shared/reading-stats/contract'

const TODAY = '2026-11-21'
const base = { today: TODAY, zone: 'UTC', history: [], reads: [], yearGoal: null }

describe('toStatsState', () => {
  it('reads a day as at most 24 hours, reading first, and leaves out days after today', () => {
    const stats = toStatsState({
      ...base,
      totals: [
        { day: TODAY, kind: 'reading', seconds: 80_000 },
        { day: TODAY, kind: 'listening', seconds: 20_000 },
        { day: '2026-11-22', kind: 'reading', seconds: 600 },
      ],
      finished: [],
    })
    expect(stats.todaySeconds).toBe(MAX_DAY_SECONDS)
    expect(stats.week.at(-1)).toEqual({
      day: TODAY,
      readingSeconds: 80_000,
      listeningSeconds: MAX_DAY_SECONDS - 80_000,
      goalMinutes: 15,
      met: true,
    })
    expect(stats.totals.all).toEqual({ reading: 80_000, listening: MAX_DAY_SECONDS - 80_000 })
  })

  it('lists at most the newest 100 finished books, and counts this year’s in the zone', () => {
    const finished = Array.from({ length: MAX_FINISHED_SHOWN + 5 }, (_, i) => ({
      book: `book-${i}`,
      title: `Book ${i}`,
      href: `/library/s/book-${i}`,
      finishedAt: new Date(Date.UTC(2026, 10, 20, 12) - i * 3_600_000),
      reads: i === 0 ? 3 : 1,
    }))
    finished.push({
      book: 'late',
      title: 'Late',
      href: '/library/s/late',
      finishedAt: new Date('2025-12-31T23:30:00Z'),
      reads: 1,
    })
    const utc = toStatsState({ ...base, totals: [], finished })
    expect(utc.finished).toHaveLength(MAX_FINISHED_SHOWN)
    expect(utc.finished[0]).toEqual({
      book: 'book-0',
      title: 'Book 0',
      href: '/library/s/book-0',
      finishedAt: '2026-11-20T12:00:00.000Z',
      reads: 3,
    })
    expect(utc.finishedThisYear).toBe(MAX_FINISHED_SHOWN + 5)
    const east = toStatsState({ ...base, zone: 'Pacific/Kiritimati', totals: [], finished })
    expect(east.finishedThisYear).toBe(MAX_FINISHED_SHOWN + 6)
    expect(east.hasAny).toBe(true)
  })
})

describe('toStatsState’s yearly goal', () => {
  const HOUR = 3_600
  /** 112 hours and 59:59 this year, each day under its 24-hour cap, and a day of last year's that doesn't count. */
  const totals = [
    { day: TODAY, kind: 'reading' as const, seconds: 20 * HOUR },
    { day: '2026-11-20', kind: 'reading' as const, seconds: 20 * HOUR },
    { day: '2026-11-19', kind: 'reading' as const, seconds: 10 * HOUR },
    { day: '2026-03-02', kind: 'listening' as const, seconds: 20 * HOUR },
    { day: '2026-03-03', kind: 'listening' as const, seconds: 20 * HOUR },
    { day: '2026-03-04', kind: 'listening' as const, seconds: 22 * HOUR + 3_599 },
    { day: '2025-12-31', kind: 'reading' as const, seconds: 20 * HOUR },
  ]
  const reads = [
    new Date('2026-11-20T10:00:00Z'),
    new Date('2026-06-01T10:00:00Z'),
    new Date('2026-01-01T00:30:00Z'),
    new Date('2025-12-31T23:30:00Z'),
  ]
  const stateFor = (yearGoal: { books: number | null; hours: number | null } | null, zone = 'UTC') =>
    toStatsState({ ...base, zone, totals, reads, yearGoal, finished: [] }).yearGoal

  it('is empty for this year when the reader set no goal', () => {
    expect(stateFor(null)).toEqual({ year: 2026, books: null, hours: null })
  })

  it('counts this year’s reads in the zone against a books goal', () => {
    /** 21 November 2026 is day 325, so a goal of 24 books expects floor(24 × 325 / 365) = 21 by today. */
    expect(stateFor({ books: 24, hours: null })).toEqual({
      year: 2026,
      books: { done: 3, goal: 24, met: false, ahead: 3 - 21 },
      hours: null,
    })
    expect(stateFor({ books: 24, hours: null }, 'Pacific/Kiritimati').books?.done).toBe(4)
    expect(stateFor({ books: 24, hours: null }, 'America/Los_Angeles').books?.done).toBe(2)
  })

  it('counts this year’s whole hours of reading and listening against an hours goal', () => {
    expect(stateFor({ books: null, hours: 120 })).toEqual({
      year: 2026,
      books: null,
      hours: { done: 112, goal: 120, met: false, ahead: 112 - 106 },
    })
  })

  it('gives both when both are set', () => {
    const both = stateFor({ books: 3, hours: 100 })
    expect(both.books).toEqual({ done: 3, goal: 3, met: true, ahead: 3 - 2 })
    expect(both.hours).toEqual({ done: 112, goal: 100, met: true, ahead: 112 - 89 })
  })

  it('counts a book read twice this year twice', () => {
    const twice = [new Date('2026-11-01T10:00:00Z'), new Date('2026-02-01T10:00:00Z')]
    const stats = toStatsState({ ...base, totals: [], reads: twice, yearGoal: { books: 2, hours: null }, finished: [] })
    expect(stats.yearGoal.books).toEqual({ done: 2, goal: 2, met: true, ahead: 1 })
  })
})

describe('toSummaryState', () => {
  it('agrees with the stats on today, the goal and the streak', () => {
    const rows = {
      ...base,
      history: [{ fromDay: '2026-11-01', minutes: 5 }],
      totals: [
        { day: TODAY, kind: 'reading' as const, seconds: 400 },
        { day: '2026-11-20', kind: 'listening' as const, seconds: 300 },
      ],
    }
    const stats = toStatsState({ ...rows, reads: [], yearGoal: null, finished: [] })
    expect(toSummaryState({ ...rows, readsThisYear: 0, yearGoal: null })).toEqual({
      state: 'ready',
      todaySeconds: stats.todaySeconds,
      goalMinutes: 5,
      current: 2,
      todayMet: true,
      yearBooks: null,
    })
    expect(stats.current).toBe(2)
  })

  it('gives the books goal’s pace from this year’s reads when one is set', () => {
    /** 21 November 2026 is day 325, so a goal of 24 books expects floor(24 × 325 / 365) = 21 by today. */
    const summary = toSummaryState({ ...base, totals: [], readsThisYear: 7, yearGoal: { books: 24, hours: 200 } })
    expect(summary.yearBooks).toEqual({ done: 7, goal: 24, met: false, ahead: 7 - 21 })
  })

  it('gives no books pace without a goal, or with an hours goal only', () => {
    expect(toSummaryState({ ...base, totals: [], readsThisYear: 7, yearGoal: null }).yearBooks).toBeNull()
    expect(
      toSummaryState({ ...base, totals: [], readsThisYear: 7, yearGoal: { books: null, hours: 200 } }).yearBooks,
    ).toBeNull()
  })
})
