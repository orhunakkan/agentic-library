import { describe, expect, it } from 'vitest'
import {
  booksFinishedText,
  busiestMonthText,
  daysText,
  highlightsText,
  noBooksFinishedText,
  runText,
  yearEmptyText,
  yearImageAltText,
  yearTitleText,
} from '~/client/features/reading-stats/year-text'
import {
  busiestMonthLine,
  highlightsLine,
  runLine,
  yearEmptyLine,
  yearImageAlt,
  yearTitle,
} from '~/shared/reading-stats/year-copy'
import type { YearReview } from '~/shared/reading-stats/year-review'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

const REVIEW: YearReview = {
  year: 2025,
  complete: true,
  readingSeconds: 7_200,
  listeningSeconds: 1_800,
  daysRead: 142,
  longestRun: 1,
  busiestMonth: { month: 3, seconds: 5_400 },
  finished: [],
  highlights: 1_318,
  mostHighlighted: { book: 'emma', title: 'Éḿḿá', href: null, count: 40 },
}

describe('the year in review’s words', () => {
  it('say in English what the card the server draws says', () => {
    expect(yearTitleText(english, 2025, true)).toBe(yearTitle(2025, true))
    expect(yearTitleText(english, 2026, false)).toBe(yearTitle(2026, false))
    expect([runText(english, 1), runText(english, 23)]).toEqual([runLine(1), runLine(23)])
    expect(highlightsText(english, 1_318)).toBe(highlightsLine(1_318))
    expect(busiestMonthText(english, 12)).toBe(busiestMonthLine(12))
    expect(yearEmptyText(english, 2026, false)).toBe(yearEmptyLine(2026, false))
    expect(yearEmptyText(english, 2024, true)).toBe(yearEmptyLine(2024, true))
    for (const titles of [true, false])
      expect(yearImageAltText(english, REVIEW, titles)).toBe(yearImageAlt(REVIEW, titles))
    const short = { ...REVIEW, readingSeconds: 600, listeningSeconds: 0, daysRead: 0, longestRun: 0, highlights: 0 }
    expect(yearImageAltText(english, short, true)).toBe(yearImageAlt(short, true))
  })

  it('count days and books, with the re-reads', () => {
    expect([daysText(english, 1), daysText(english, 2)]).toEqual(['1 day', '2 days'])
    expect(booksFinishedText(english, 1, 0)).toBe('1 book')
    expect(booksFinishedText(english, 3, 1)).toBe('3 books (1 re-read)')
    expect(booksFinishedText(english, 3, 2)).toBe('3 books (2 re-reads)')
    expect(noBooksFinishedText(english, 2025)).toBe('No books finished in 2025.')
  })

  it('leave no English in the pseudo-locale', () => {
    const texts = [
      yearTitleText(pseudo, 2025, true),
      yearTitleText(pseudo, 2026, false),
      runText(pseudo, 3),
      highlightsText(pseudo, 2),
      busiestMonthText(pseudo, 3),
      yearEmptyText(pseudo, 2026, false),
      booksFinishedText(pseudo, 3, 1),
      noBooksFinishedText(pseudo, 2025),
      daysText(pseudo, 2),
      yearImageAltText(pseudo, REVIEW, true),
    ]
    expect(untranslatedWords(texts)).toEqual([])
  })
})
