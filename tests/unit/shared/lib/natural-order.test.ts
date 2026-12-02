import { describe, expect, it } from 'vitest'
import { compareCodeUnits, naturalOrder } from '~/shared/lib/natural-order'

const sorted = (names: readonly string[]) => [...names].sort(naturalOrder.compare)

describe('naturalOrder', () => {
  it('puts numbers in order of their value, not of their digits', () => {
    expect(sorted(['Book 10', 'Book 2', 'Book 1'])).toEqual(['Book 1', 'Book 2', 'Book 10'])
  })

  it('leaves case and accents aside', () => {
    expect(naturalOrder.compare('emile', 'Émile')).toBe(0)
    expect(sorted(['banana', 'Cherry', 'apple'])).toEqual(['apple', 'banana', 'Cherry'])
  })

  it('compares as a plain function, so a sort can take it as it is', () => {
    const { compare } = naturalOrder
    expect(compare('chapter 9.mp3', 'chapter 10.mp3')).toBeLessThan(0)
  })
})

describe('compareCodeUnits', () => {
  it('answers -1, 0 or 1, and 0 only for the same string', () => {
    expect(compareCodeUnits('a', 'b')).toBe(-1)
    expect(compareCodeUnits('b', 'a')).toBe(1)
    expect(compareCodeUnits('emile', 'emile')).toBe(0)
  })

  it('orders by code unit, not by locale: capitals first, accents after z, numbers by their digits', () => {
    expect(compareCodeUnits('Emile', 'emile')).toBe(-1)
    expect(compareCodeUnits('émile', 'zola')).toBe(1)
    expect(compareCodeUnits('Book 10', 'Book 2')).toBe(-1)
  })

  it('compares UTF-16 code units, so a character past U+FFFF sorts by its first surrogate', () => {
    expect(compareCodeUnits('\u{1F600}', '\uFFFF')).toBe(-1)
  })
})
