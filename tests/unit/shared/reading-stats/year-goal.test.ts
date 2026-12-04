import { describe, expect, it } from 'vitest'
import { paceOf, yearFraction } from '~/shared/reading-stats/year-goal'

describe('yearFraction', () => {
  it('counts the year gone by the end of today: one day of 365 on 1 January, all of it on 31 December', () => {
    expect(yearFraction('2026-01-01')).toBe(1 / 365)
    expect(yearFraction('2026-07-02')).toBe(183 / 365)
    expect(yearFraction('2026-12-31')).toBe(1)
  })

  it('counts 366 days in a leap year, 29 February among them', () => {
    expect(yearFraction('2028-01-01')).toBe(1 / 366)
    expect(yearFraction('2028-02-29')).toBe(60 / 366)
    expect(yearFraction('2028-03-01')).toBe(61 / 366)
    expect(yearFraction('2028-12-31')).toBe(1)
  })
})

describe('paceOf', () => {
  /** 2 July 2026 is day 183, so a goal of 24 expects floor(24 × 183 / 365) = 12 by its end. */
  const JULY_2 = '2026-07-02'

  it('is on track at exactly the count expected so far', () => {
    expect(paceOf(12, 24, JULY_2)).toEqual({ done: 12, goal: 24, met: false, ahead: 0 })
  })

  it('is behind by the shortfall, as a negative number', () => {
    expect(paceOf(10, 24, JULY_2)).toEqual({ done: 10, goal: 24, met: false, ahead: -2 })
  })

  it('is ahead by the surplus', () => {
    expect(paceOf(15, 24, JULY_2)).toEqual({ done: 15, goal: 24, met: false, ahead: 3 })
  })

  it('is met at the goal and past it', () => {
    expect(paceOf(24, 24, JULY_2)).toEqual({ done: 24, goal: 24, met: true, ahead: 12 })
    expect(paceOf(30, 24, '2026-12-31')).toEqual({ done: 30, goal: 24, met: true, ahead: 6 })
  })

  it('expects nothing yet on 1 January and the whole goal on 31 December', () => {
    expect(paceOf(0, 24, '2026-01-01')).toEqual({ done: 0, goal: 24, met: false, ahead: 0 })
    expect(paceOf(23, 24, '2026-12-31')).toEqual({ done: 23, goal: 24, met: false, ahead: -1 })
  })

  it('rounds the expected count down without a floating-point slip', () => {
    /** 365 × 73 / 365 is exactly 73, where 365 × (73 / 365) in floating point may land a hair either side. */
    expect(paceOf(73, 365, '2026-03-14').ahead).toBe(0)
    for (let day = 1; day <= 365; day++) {
      const today = new Date(Date.UTC(2026, 0, day)).toISOString().slice(0, 10)
      expect(paceOf(day, 365, today).ahead).toBe(0)
    }
  })
})
