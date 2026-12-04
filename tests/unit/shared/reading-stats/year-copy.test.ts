import { describe, expect, it } from 'vitest'
import {
  booksFinishedLine,
  busiestMonthLine,
  cardTimeLine,
  daysReadLine,
  highlightsLine,
  rereadsNote,
  runLine,
  yearEmptyLine,
  yearReviewHref,
  yearTitle,
} from '~/shared/reading-stats/year-copy'

describe('the year in review’s copy', () => {
  it('titles a finished year, and a year still running as so far', () => {
    expect(yearTitle(2025, true)).toBe('Your 2025 in reading')
    expect(yearTitle(2026, false)).toBe('Your 2026 so far')
  })

  it('counts days, runs, books and highlights, one and many', () => {
    expect([daysReadLine(1), daysReadLine(142)]).toEqual(['1 day with reading', '142 days with reading'])
    expect([runLine(1), runLine(23)]).toEqual(['1 day in a row', '23 days in a row'])
    expect([booksFinishedLine(1), booksFinishedLine(12)]).toEqual(['1 book finished', '12 books finished'])
    expect([highlightsLine(1), highlightsLine(1_318)]).toEqual(['1 highlight', '1,318 highlights'])
  })

  it('names the busiest month', () => {
    expect(busiestMonthLine(1)).toBe('Most in January')
    expect(busiestMonthLine(12)).toBe('Most in December')
  })

  it('notes re-reads only when there are some', () => {
    expect(rereadsNote(0)).toBeNull()
    expect(rereadsNote(1)).toBe('(1 re-read)')
    expect(rereadsNote(2)).toBe('(2 re-reads)')
  })

  it('reads the card’s time in hours, or minutes under an hour', () => {
    expect(cardTimeLine(0)).toBe('0 minutes')
    expect(cardTimeLine(60)).toBe('1 minute')
    expect(cardTimeLine(3_599)).toBe('59 minutes')
    expect(cardTimeLine(3_600)).toBe('1 hour')
    expect(cardTimeLine(511_200)).toBe('142 hours')
  })

  it('says a year so far has nothing yet, and a past year had nothing', () => {
    expect(yearEmptyLine(2026, false)).toBe(
      'Nothing read in 2026 yet. Time you spend reading while signed in shows here.',
    )
    expect(yearEmptyLine(2024, true)).toBe('Nothing read in 2024.')
  })

  it('links to a year’s page', () => {
    expect(yearReviewHref(2026)).toBe('/account/stats/year/2026')
  })
})
