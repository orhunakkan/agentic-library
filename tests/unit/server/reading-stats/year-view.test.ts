import { describe, expect, it } from 'vitest'
import type { DayTotal } from '~/server/reading-stats/store'
import { type ResolvedRead, toYearReview } from '~/server/reading-stats/year-view'
import { MAX_DAY_SECONDS } from '~/shared/reading-stats/contract'

const base = { year: 2026, today: '2026-12-04', zone: 'UTC', totals: [], finished: [], highlights: [] }

const reading = (day: string, seconds: number): DayTotal => ({ day, kind: 'reading', seconds })
const listening = (day: string, seconds: number): DayTotal => ({ day, kind: 'listening', seconds })

const read = (book: string, finishedAt: string, href: string | null = `/library/s/${book}`): ResolvedRead => ({
  book,
  title: `Title of ${book}`,
  author: 'Ada',
  href,
  finishedAt: new Date(finishedAt),
})

describe('toYearReview', () => {
  it('sums reading and listening inside the year only', () => {
    const review = toYearReview({
      ...base,
      totals: [
        reading('2025-12-31', 1_000),
        reading('2026-01-01', 600),
        listening('2026-01-01', 300),
        reading('2026-07-15', 1_200),
        reading('2027-01-01', 5_000),
      ],
    })
    expect(review.readingSeconds).toBe(1_800)
    expect(review.listeningSeconds).toBe(300)
  })

  it('reads a day as at most 24 hours, reading first', () => {
    const review = toYearReview({
      ...base,
      totals: [reading('2026-03-01', 80_000), listening('2026-03-01', 20_000)],
    })
    expect(review.readingSeconds).toBe(80_000)
    expect(review.listeningSeconds).toBe(MAX_DAY_SECONDS - 80_000)
  })

  it('leaves out days after today', () => {
    const review = toYearReview({ ...base, totals: [reading('2026-12-05', 600)] })
    expect(review.readingSeconds).toBe(0)
    expect(review.daysRead).toBe(0)
  })

  it('counts a day read from a minute of reading or listening together', () => {
    const review = toYearReview({
      ...base,
      totals: [
        reading('2026-02-01', 59),
        reading('2026-02-02', 30),
        listening('2026-02-02', 30),
        listening('2026-02-03', 60),
      ],
    })
    expect(review.daysRead).toBe(2)
  })

  it('finds the longest run across a month boundary, broken by a missed day', () => {
    const review = toYearReview({
      ...base,
      totals: [
        reading('2026-01-30', 600),
        reading('2026-01-31', 600),
        reading('2026-02-01', 600),
        reading('2026-02-02', 600),
        reading('2026-02-03', 10),
        reading('2026-02-04', 600),
        reading('2026-02-05', 600),
        reading('2026-05-01', 600),
      ],
    })
    expect(review.longestRun).toBe(4)
    expect(review.daysRead).toBe(7)
  })

  it('counts no run into the year from the year before', () => {
    const review = toYearReview({
      ...base,
      totals: [reading('2025-12-30', 600), reading('2025-12-31', 600), reading('2026-01-01', 600)],
    })
    expect(review.longestRun).toBe(1)
  })

  it('names the busiest month by seconds, the earlier on a tie', () => {
    const review = toYearReview({
      ...base,
      totals: [
        reading('2026-03-01', 600),
        listening('2026-03-20', 600),
        reading('2026-05-01', 1_200),
        reading('2026-09-09', 900),
      ],
    })
    expect(review.busiestMonth).toEqual({ month: 3, seconds: 1_200 })
  })

  it('answers a year with nothing as zeros and no lists', () => {
    expect(toYearReview(base)).toEqual({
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
    })
  })

  it('is complete from the first day of the next year, and not on the year’s last day', () => {
    expect(toYearReview({ ...base, today: '2026-12-31' }).complete).toBe(false)
    expect(toYearReview({ ...base, today: '2027-01-01' }).complete).toBe(true)
    expect(toYearReview({ ...base, year: 2025, today: '2026-12-31' }).complete).toBe(true)
  })

  it('lists the year’s finishes oldest first, in the reader’s zone, each re-read marked', () => {
    const finished = [
      read('emma', '2026-11-01T12:00:00Z'),
      read('dune', '2026-12-31T16:00:00Z'),
      read('emma', '2026-04-01T12:00:00Z'),
      read('ulysses', '2025-12-31T16:00:00Z', null),
      read('dune', '2024-05-01T12:00:00Z'),
    ]
    const utc = toYearReview({ ...base, finished })
    expect(utc.finished.map((b) => [b.book, b.finishedAt, b.reread])).toEqual([
      ['emma', '2026-04-01T12:00:00.000Z', false],
      ['emma', '2026-11-01T12:00:00.000Z', true],
      ['dune', '2026-12-31T16:00:00.000Z', true],
    ])
    const tokyo = toYearReview({ ...base, zone: 'Asia/Tokyo', finished })
    expect(tokyo.finished.map((b) => b.book)).toEqual(['ulysses', 'emma', 'emma'])
    expect(tokyo.finished[0]).toEqual({
      book: 'ulysses',
      title: 'Title of ulysses',
      author: 'Ada',
      href: null,
      finishedAt: '2025-12-31T16:00:00.000Z',
      reread: false,
    })
  })

  it('counts every highlight, and names the most-highlighted book still in the library', () => {
    const review = toYearReview({
      ...base,
      highlights: [
        { book: 'gone', title: 'A book no longer in the library', href: null, count: 40 },
        { book: 'emma', title: 'Emma', href: '/library/s/emma', count: 12 },
        { book: 'dune', title: 'Dune', href: '/library/s/dune', count: 12 },
        { book: 'ulysses', title: 'Ulysses', href: '/library/s/ulysses', count: 3 },
      ],
    })
    expect(review.highlights).toBe(67)
    expect(review.mostHighlighted).toEqual({ book: 'dune', title: 'Dune', href: '/library/s/dune', count: 12 })
  })
})
