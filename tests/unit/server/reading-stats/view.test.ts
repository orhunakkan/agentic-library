import { describe, expect, it } from 'vitest'
import { booksFrom, speedFrom, toStatsState, toSummaryState } from '~/server/reading-stats/view'
import {
  MAX_BOOK_TIMES_SHOWN,
  MAX_DAY_SECONDS,
  MAX_FINISHED_SHOWN,
  MAX_SESSIONS_SHOWN,
} from '~/shared/reading-stats/contract'
import { addDays, weekdayOf } from '~/shared/reading-stats/days'

const TODAY = '2026-11-21'
const base = {
  today: TODAY,
  zone: 'UTC',
  history: [],
  reads: [],
  yearGoal: null,
  bookTimes: [],
  sessions: [],
  split: { unsplitThisYear: false, firstStartedAt: null },
  speed: { words: 0, wordSeconds: 0 },
}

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

describe('toStatsState’s time by book', () => {
  const row = (book: string, kind: 'reading' | 'listening', seconds: number, sessions: number, lastDay: string) => ({
    book,
    title: book.toUpperCase(),
    href: `/library/s/${book}`,
    kind,
    seconds,
    sessions,
    lastDay,
  })

  it('puts each book’s reading and listening together, the most time first, and the latest read first on a tie', () => {
    const stats = toStatsState({
      ...base,
      totals: [],
      finished: [],
      bookTimes: [
        row('emma', 'reading', 600, 2, '2026-11-02'),
        row('persuasion', 'reading', 1200, 1, '2026-10-01'),
        row('emma', 'listening', 900, 3, '2026-11-20'),
        row('sanditon', 'listening', 1200, 1, '2026-11-01'),
      ],
    })
    expect(stats.books).toEqual([
      {
        book: 'emma',
        title: 'EMMA',
        href: '/library/s/emma',
        readingSeconds: 600,
        listeningSeconds: 900,
        sessions: 5,
        lastDay: '2026-11-20',
      },
      {
        book: 'sanditon',
        title: 'SANDITON',
        href: '/library/s/sanditon',
        readingSeconds: 0,
        listeningSeconds: 1200,
        sessions: 1,
        lastDay: '2026-11-01',
      },
      {
        book: 'persuasion',
        title: 'PERSUASION',
        href: '/library/s/persuasion',
        readingSeconds: 1200,
        listeningSeconds: 0,
        sessions: 1,
        lastDay: '2026-10-01',
      },
    ])
  })

  it('orders books with the same time and last day by title', () => {
    const stats = toStatsState({
      ...base,
      totals: [],
      finished: [],
      bookTimes: [row('persuasion', 'reading', 600, 1, '2026-11-02'), row('emma', 'reading', 600, 1, '2026-11-02')],
    })
    expect(stats.books.map((b) => b.book)).toEqual(['emma', 'persuasion'])
  })

  it('covers this year only, from 1 January of today’s year in the reader’s zone', () => {
    expect(booksFrom(TODAY)).toBe('2026-01-01')
    expect(booksFrom('2027-01-01')).toBe('2027-01-01')
    const stats = toStatsState({
      ...base,
      totals: [],
      finished: [],
      bookTimes: [row('emma', 'reading', 600, 1, '2026-01-01'), row('persuasion', 'reading', 900, 1, '2025-12-31')],
    })
    expect(stats.books.map((b) => b.book)).toEqual(['emma'])
  })

  it('lists the 20 books with the most time', () => {
    const bookTimes = Array.from({ length: MAX_BOOK_TIMES_SHOWN + 3 }, (_, i) =>
      row(`book-${i}`, 'reading', 60 * (i + 1), 1, '2026-11-01'),
    )
    const stats = toStatsState({ ...base, totals: [], finished: [], bookTimes })
    expect(stats.books).toHaveLength(MAX_BOOK_TIMES_SHOWN)
    expect(stats.books[0]?.book).toBe(`book-${MAX_BOOK_TIMES_SHOWN + 2}`)
    expect(stats.books.at(-1)?.book).toBe('book-3')
  })
})

describe('toStatsState’s recent sessions', () => {
  const session = (words: number, wordSeconds: number, minute = 0) => ({
    id: `00000000-0000-4000-8000-${String(minute).padStart(12, '0')}`,
    book: 'emma',
    title: 'Emma',
    href: '/library/s/emma',
    kind: 'reading' as const,
    startedAt: new Date(Date.UTC(2026, 10, 21, 9, 59 - minute)),
    seconds: 1800,
    words,
    wordSeconds,
  })

  it('gives a session’s words a minute from 120 seconds of pages read through, rounded, and none below', () => {
    const stats = toStatsState({
      ...base,
      totals: [],
      finished: [],
      sessions: [
        session(500, 120),
        session(1001, 241, 1),
        session(1000, 119, 2),
        { ...session(0, 0, 3), book: null, title: null, href: null, kind: 'listening' as const },
      ],
    })
    expect(stats.sessions).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000000',
        book: 'emma',
        title: 'Emma',
        href: '/library/s/emma',
        kind: 'reading',
        startedAt: '2026-11-21T09:59:00.000Z',
        seconds: 1800,
        wordsPerMinute: 250,
      },
      expect.objectContaining({ startedAt: '2026-11-21T09:58:00.000Z', wordsPerMinute: 249 }),
      expect.objectContaining({ wordsPerMinute: null }),
      {
        id: '00000000-0000-4000-8000-000000000003',
        book: null,
        title: null,
        href: null,
        kind: 'listening',
        startedAt: '2026-11-21T09:56:00.000Z',
        seconds: 1800,
        wordsPerMinute: null,
      },
    ])
  })

  it('keeps the newest 20', () => {
    const sessions = Array.from({ length: MAX_SESSIONS_SHOWN + 2 }, (_, i) => session(0, 0, i))
    const stats = toStatsState({ ...base, totals: [], finished: [], sessions })
    expect(stats.sessions).toHaveLength(MAX_SESSIONS_SHOWN)
    expect(stats.sessions[0]?.startedAt).toBe('2026-11-21T09:59:00.000Z')
  })
})

describe('toStatsState’s zone', () => {
  it('is the reader’s, so the page shows times as the server rendered them', () => {
    expect(toStatsState({ ...base, zone: 'Europe/Istanbul', totals: [], finished: [] }).zone).toBe('Europe/Istanbul')
  })
})

describe('toStatsState’s note on time not split by book', () => {
  const stateFor = (split: { unsplitThisYear: boolean; firstStartedAt: Date | null }, zone = 'UTC') =>
    toStatsState({ ...base, zone, totals: [], finished: [], split }).unsplitBefore

  it('is the day the first session with a start began, in the reader’s zone, while this year has time with none', () => {
    const first = new Date('2026-12-03T23:30:00Z')
    expect(stateFor({ unsplitThisYear: true, firstStartedAt: first })).toBe('2026-12-03')
    expect(stateFor({ unsplitThisYear: true, firstStartedAt: first }, 'Europe/Istanbul')).toBe('2026-12-04')
  })

  it('is today when no session has a start yet, and none when this year’s time all has one', () => {
    expect(stateFor({ unsplitThisYear: true, firstStartedAt: null })).toBe(TODAY)
    expect(stateFor({ unsplitThisYear: false, firstStartedAt: new Date('2026-12-03T10:00:00Z') })).toBeNull()
  })
})

describe('toStatsState’s calendar', () => {
  it('runs from the Sunday 52 weeks before this week’s Sunday up to today, one entry a day', () => {
    for (const today of ['2026-11-21', '2026-11-22', '2026-11-25']) {
      const { calendar } = toStatsState({ ...base, today, totals: [], finished: [] })
      const first = calendar[0]?.day ?? ''
      expect(weekdayOf(first)).toBe(0)
      expect(first).toBe(addDays(today, -weekdayOf(today) - 52 * 7))
      expect(calendar.at(-1)?.day).toBe(today)
      expect(calendar).toHaveLength(52 * 7 + weekdayOf(today) + 1)
      expect(calendar.every((entry, i) => i === 0 || entry.day === addDays(calendar[i - 1]?.day ?? '', 1))).toBe(true)
    }
  })

  it('gives each day its time, from the same totals as the week, and the goal of that day', () => {
    const { calendar, week } = toStatsState({
      ...base,
      totals: [
        { day: TODAY, kind: 'reading', seconds: 600 },
        { day: TODAY, kind: 'listening', seconds: 600 },
        { day: '2026-03-02', kind: 'reading', seconds: 1200 },
        { day: '2025-11-01', kind: 'reading', seconds: 1200 },
      ],
      history: [
        { fromDay: '2026-01-01', minutes: 30 },
        { fromDay: '2026-06-01', minutes: 10 },
      ],
      finished: [],
    })
    const on = (day: string) => calendar.find((entry) => entry.day === day)
    expect(on(TODAY)).toEqual({ day: TODAY, seconds: 1200, goalMinutes: 10, met: true })
    expect(on(TODAY)?.seconds).toBe((week.at(-1)?.readingSeconds ?? 0) + (week.at(-1)?.listeningSeconds ?? 0))
    expect(on('2026-03-02')).toEqual({ day: '2026-03-02', seconds: 1200, goalMinutes: 30, met: false })
    expect(on('2025-12-01')).toEqual({ day: '2025-12-01', seconds: 0, goalMinutes: 15, met: false })
    expect(on('2025-11-01')).toBeUndefined()
  })
})

describe('toStatsState’s reading speed', () => {
  const speedOf = (words: number, wordSeconds: number) =>
    toStatsState({ ...base, totals: [], finished: [], speed: { words, wordSeconds } }).speed

  it('covers today and the 89 days before', () => {
    expect(speedFrom(TODAY)).toBe('2026-08-24')
  })

  it('gives the words a minute, rounded, over the last 90 days once there are 10 minutes of pages read through', () => {
    expect(speedOf(2450, 600)).toEqual({ wordsPerMinute: 245, days: 90 })
    expect(speedOf(2453, 600)).toEqual({ wordsPerMinute: 245, days: 90 })
    expect(speedOf(2455, 600)).toEqual({ wordsPerMinute: 246, days: 90 })
  })

  it('is none below 10 minutes', () => {
    expect(speedOf(2445, 599)).toBeNull()
    expect(speedOf(0, 0)).toBeNull()
  })
})
