import { describe, expect, it } from 'vitest'
import { isStars, isWholeStars, MAX_STARS, MIN_STARS, STAR_VALUES, WHOLE_STARS } from '~/shared/ratings/ratings'

const NOT_A_NUMBER_OF_STARS = [
  0,
  6,
  -1,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  '3',
  '4.5',
  null,
  undefined,
  true,
  [3],
  {},
]

describe('isStars', () => {
  it('takes each half step from a half to five', () => {
    const halfSteps = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]
    expect(halfSteps.every(isStars)).toBe(true)
    expect(STAR_VALUES).toEqual(halfSteps)
    expect([MIN_STARS, MAX_STARS]).toEqual([0.5, 5])
  })

  it('refuses anything else', () => {
    for (const value of [0.25, 2.75, 5.5, -0.5, ...NOT_A_NUMBER_OF_STARS]) expect(isStars(value)).toBe(false)
  })
})

describe('isWholeStars', () => {
  it('takes the whole stars from one to five', () => {
    expect(WHOLE_STARS).toEqual([1, 2, 3, 4, 5])
    expect(WHOLE_STARS.every(isWholeStars)).toBe(true)
  })

  it('refuses a half, and anything else', () => {
    for (const value of [0.5, 2.5, 4.5, ...NOT_A_NUMBER_OF_STARS]) expect(isWholeStars(value)).toBe(false)
  })
})
