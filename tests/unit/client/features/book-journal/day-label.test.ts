import { describe, expect, it } from 'vitest'
import { dayLabel } from '~/client/features/book-journal/day-label'

describe('dayLabel', () => {
  it('reads a calendar day with its weekday, the same in every zone', () => {
    expect(dayLabel('2026-12-03')).toBe('Thursday, 3 December 2026')
    expect(dayLabel('2027-01-01')).toBe('Friday, 1 January 2027')
  })
})
