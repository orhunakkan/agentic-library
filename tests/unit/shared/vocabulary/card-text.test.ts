import { describe, expect, it } from 'vitest'
import { FRONT_MAX } from '~/shared/flashcards/limits'
import { wordCard } from '~/shared/vocabulary/card-text'

const chars = (text: string) => [...text].length
const words = (n: number, word = 'filler') => Array.from({ length: n }, () => word).join(' ')

describe('wordCard', () => {
  it('puts the term and its whole sentence on the front, and the definition on the back', () => {
    expect(
      wordCard({ term: 'proud', sentence: 'He was the proudest man.', definition: 'Adjective: Feeling pride.' }),
    ).toEqual({ front: 'proud — “He was the proudest man.”', back: 'Adjective: Feeling pride.' })
  })

  it('is the term alone on the front for a word with no sentence', () => {
    expect(wordCard({ term: 'proud', sentence: null, definition: 'Adjective: Feeling pride.' })).toEqual({
      front: 'proud',
      back: 'Adjective: Feeling pride.',
    })
  })

  it('cuts a long sentence around the term, with an ellipsis at each cut, to fit 200 characters', () => {
    const sentence = `${words(40)} the word sauntering is here ${words(40)}`
    const { front } = wordCard({ term: 'sauntering', sentence, definition: 'd' })
    expect(chars(front)).toBeLessThanOrEqual(FRONT_MAX)
    expect(chars(front)).toBeGreaterThan(FRONT_MAX - 5)
    expect(front).toMatch(/^sauntering — “….*sauntering.*…”$/)
  })

  it('cuts only the end when the term is near the start', () => {
    const sentence = `Sauntering is the art ${words(60)}`
    const { front } = wordCard({ term: 'sauntering', sentence, definition: 'd' })
    expect(front.startsWith('sauntering — “Sauntering is the art')).toBe(true)
    expect(front.endsWith('…”')).toBe(true)
    expect(chars(front)).toBeLessThanOrEqual(FRONT_MAX)
  })

  it('cuts only the start when the term is near the end', () => {
    const sentence = `${words(60)} and that is sauntering.`
    const { front } = wordCard({ term: 'sauntering', sentence, definition: 'd' })
    expect(front.startsWith('sauntering — “…')).toBe(true)
    expect(front.endsWith('and that is sauntering.”')).toBe(true)
    expect(chars(front)).toBeLessThanOrEqual(FRONT_MAX)
  })

  it('keeps the start of a long sentence the term isn’t in', () => {
    const sentence = `Begins here ${words(60)}`
    const { front } = wordCard({ term: 'absent', sentence, definition: 'd' })
    expect(front.startsWith('absent — “Begins here')).toBe(true)
    expect(front.endsWith('…”')).toBe(true)
  })

  it('counts and cuts astral characters whole, never splitting a pair', () => {
    const sentence = `${'🙂'.repeat(150)} 𝔴𝔬𝔯𝔡 ${'🙂'.repeat(150)}`
    const { front } = wordCard({ term: '𝔴𝔬𝔯𝔡', sentence, definition: 'd' })
    expect(chars(front)).toBeLessThanOrEqual(FRONT_MAX)
    expect(front).toContain(' 𝔴𝔬𝔯𝔡 ')
    expect(front).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })
})
