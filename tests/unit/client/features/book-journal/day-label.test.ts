import { describe, expect, it } from 'vitest'
import { dayAfter, dayLabel } from '~/client/features/book-journal/day-label'

describe('dayLabel', () => {
  it('reads a calendar day with its weekday, the same in every zone', () => {
    expect(dayLabel('2026-12-03')).toBe('Thursday, 3 December 2026')
    expect(dayLabel('2027-01-01')).toBe('Friday, 1 January 2027')
  })
})

describe('dayAfter', () => {
  it('is the next calendar day, across a month and a year', () => {
    expect(dayAfter('2026-12-07')).toBe('2026-12-08')
    expect(dayAfter('2026-02-28')).toBe('2026-03-01')
    expect(dayAfter('2026-12-31')).toBe('2027-01-01')
  })
})
