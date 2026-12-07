import { describe, expect, it } from 'vitest'
import { isSpeed, SPEEDS, speedText } from '~/client/features/player/speed'

describe('SPEEDS', () => {
  it('runs from 0.75× to 3× in quarter steps', () => {
    expect(SPEEDS).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3])
  })
})

describe('isSpeed', () => {
  it('takes only the speeds the player offers', () => {
    expect(isSpeed(1)).toBe(true)
    expect(isSpeed(2.75)).toBe(true)
    expect(isSpeed(3)).toBe(true)
    expect(isSpeed(0.5)).toBe(false)
    expect(isSpeed(3.25)).toBe(false)
    expect(isSpeed(1.1)).toBe(false)
    expect(isSpeed(Number.NaN)).toBe(false)
  })
})

describe('speedText', () => {
  it('writes the speed as the speed button shows it', () => {
    expect(speedText(1)).toBe('1.0')
    expect(speedText(1.25)).toBe('1.25')
    expect(speedText(1.5)).toBe('1.5')
    expect(speedText(0.75)).toBe('0.75')
    expect(speedText(3)).toBe('3.0')
  })
})
