import { describe, expect, it } from 'vitest'
import { isReviewYear, yearParam } from '~/shared/reading-stats/year-review'

describe('isReviewYear', () => {
  it('takes whole years from 2000 to 2200 only', () => {
    expect([2000, 2026, 2200].map(isReviewYear)).toEqual([true, true, true])
    expect([1999, 2201, 2026.5, Number.NaN, '2026', null].map(isReviewYear)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ])
  })
})

describe('yearParam', () => {
  it('reads four digits in range, and nothing else', () => {
    expect(yearParam('2026')).toBe(2026)
    expect(['1999', '2201', '0x7EA', '2026.0', ' 2026', '202', '20260', ''].map(yearParam)).toEqual(Array(8).fill(null))
  })
})
