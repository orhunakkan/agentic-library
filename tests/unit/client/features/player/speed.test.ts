import { describe, expect, it } from 'vitest'
import { DEVICE_MAX_SPEED, isSpeed, playedSpeed, SPEEDS, speedsUpTo, speedText } from '~/client/features/player/speed'

describe('SPEEDS', () => {
  it('runs from 0.75× to 3× in quarter steps, then 3.5× and 4×', () => {
    expect(SPEEDS).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4])
  })
})

describe('isSpeed', () => {
  it('takes only the speeds the player offers', () => {
    expect(isSpeed(1)).toBe(true)
    expect(isSpeed(2.75)).toBe(true)
    expect(isSpeed(3)).toBe(true)
    expect(isSpeed(3.5)).toBe(true)
    expect(isSpeed(4)).toBe(true)
    expect(isSpeed(0.5)).toBe(false)
    expect(isSpeed(3.25)).toBe(false)
    expect(isSpeed(4.5)).toBe(false)
    expect(isSpeed(1.1)).toBe(false)
    expect(isSpeed(Number.NaN)).toBe(false)
  })
})

describe('speedsUpTo', () => {
  it('keeps only the speeds up to the given cap', () => {
    expect(DEVICE_MAX_SPEED).toBe(3)
    expect(speedsUpTo(DEVICE_MAX_SPEED)).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3])
    expect(speedsUpTo(4)).toEqual([...SPEEDS])
    expect(speedsUpTo(1.5)).toEqual([0.75, 1, 1.25, 1.5])
  })
})

describe('playedSpeed', () => {
  it('caps device voices at 3× and leaves audio engines at the stored speed', () => {
    expect(playedSpeed(4, 'device')).toBe(3)
    expect(playedSpeed(3.5, 'device')).toBe(3)
    expect(playedSpeed(2.5, 'device')).toBe(2.5)
    expect(playedSpeed(4, 'local')).toBe(4)
    expect(playedSpeed(3.5, 'cloud')).toBe(3.5)
    expect(playedSpeed(4, 'audiobook')).toBe(4)
  })
})

describe('speedText', () => {
  it('writes the speed as the speed button shows it', () => {
    expect(speedText(1)).toBe('1.0')
    expect(speedText(1.25)).toBe('1.25')
    expect(speedText(1.5)).toBe('1.5')
    expect(speedText(0.75)).toBe('0.75')
    expect(speedText(3)).toBe('3.0')
    expect(speedText(3.5)).toBe('3.5')
    expect(speedText(4)).toBe('4.0')
  })
})
