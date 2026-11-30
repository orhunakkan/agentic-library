import { describe, expect, it } from 'vitest'
import { naturalOrder } from '~/shared/lib/natural-order'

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
