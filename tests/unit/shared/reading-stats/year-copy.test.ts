import { describe, expect, it } from 'vitest'
import {
  booksFinishedLine,
  cardTimeLine,
  daysReadLine,
  highlightsLine,
  runLine,
  yearNumberLines,
  yearReviewHref,
} from '~/shared/reading-stats/year-copy'
import type { YearReview } from '~/shared/reading-stats/year-review'

describe('the year in review’s copy', () => {
  it('counts days, runs, books and highlights, one and many', () => {
    expect([daysReadLine(1), daysReadLine(142)]).toEqual(['1 day with reading', '142 days with reading'])
    expect([runLine(1), runLine(23)]).toEqual(['1 day in a row', '23 days in a row'])
    expect([booksFinishedLine(1), booksFinishedLine(12)]).toEqual(['1 book finished', '12 books finished'])
    expect([highlightsLine(1), highlightsLine(1_318)]).toEqual(['1 highlight', '1,318 highlights'])
  })

  it('reads the card’s time in hours, or minutes under an hour', () => {
    expect(cardTimeLine(0)).toBe('0 minutes')
    expect(cardTimeLine(60)).toBe('1 minute')
    expect(cardTimeLine(3_599)).toBe('59 minutes')
    expect(cardTimeLine(3_600)).toBe('1 hour')
    expect(cardTimeLine(511_200)).toBe('142 hours')
  })

  it('links to a year’s page', () => {
    expect(yearReviewHref(2026)).toBe('/account/stats/year/2026')
  })

  it('lists the year’s numbers that aren’t nought, as the card shows them', () => {
    expect(yearNumberLines(review())).toEqual([
      '142 days with reading',
      '23 days in a row',
      '2 books finished',
      '318 highlights',
    ])
    expect(yearNumberLines(review({ daysRead: 0, longestRun: 0, finished: [], highlights: 0 }))).toEqual([])
  })
})

function review(fields: Partial<YearReview> = {}): YearReview {
  const book = {
    book: 'walden',
    title: 'Walden',
    author: 'Thoreau',
    href: null,
    finishedAt: '2025-01-01T00:00:00.000Z',
    reread: false,
  }
  return {
    year: 2025,
    complete: true,
    readingSeconds: 400_000,
    listeningSeconds: 111_200,
    daysRead: 142,
    longestRun: 23,
    busiestMonth: { month: 3, seconds: 60_000 },
    finished: [book, { ...book, reread: true }],
    highlights: 318,
    mostHighlighted: { book: 'walden', title: 'Walden', href: null, count: 40 },
    ...fields,
  }
}
