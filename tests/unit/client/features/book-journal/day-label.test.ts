import { describe, expect, it } from 'vitest'
import { dayLabel } from '~/client/features/book-journal/day-label'
import { untranslatedWords } from '../../../../support/client/i18n'

describe('dayLabel', () => {
  it('reads a calendar day with its weekday, the same in every zone', () => {
    expect(dayLabel('2026-12-03', 'en-GB')).toBe('Thursday, 3 December 2026')
    expect(dayLabel('2027-01-01', 'en-GB')).toBe('Friday, 1 January 2027')
  })

  it('writes the day for the page’s locale', () => {
    expect(dayLabel('2026-12-03', 'de')).toBe('Donnerstag, 3. Dezember 2026')
  })

  it('accents the day in the pseudo-locale, as its messages are', () => {
    expect(untranslatedWords([dayLabel('2026-12-03', 'en-XA')])).toEqual([])
  })
})
