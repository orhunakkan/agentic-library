import { describe, expect, it } from 'vitest'
import { cardBackFromHighlight } from '~/shared/flashcards/card-from-highlight'
import { BACK_MAX } from '~/shared/flashcards/limits'
import { codePointCount } from '~/shared/lib/code-point-count'

describe('cardBackFromHighlight', () => {
  it('is the passage, then the note on a new line', () => {
    expect(cardBackFromHighlight('It is a truth universally acknowledged.', 'The opening line.')).toBe(
      'It is a truth universally acknowledged.\nThe opening line.',
    )
  })

  it('is the passage alone with no note, or a blank one', () => {
    expect(cardBackFromHighlight('A passage.', null)).toBe('A passage.')
    expect(cardBackFromHighlight('A passage.', '  \n ')).toBe('A passage.')
  })

  it('trims the passage and the note', () => {
    expect(cardBackFromHighlight('  A passage.\n', '  A note. ')).toBe('A passage.\nA note.')
  })

  it('keeps a passage of exactly 500 characters whole', () => {
    const passage = 'x'.repeat(BACK_MAX)
    expect(cardBackFromHighlight(passage, null)).toBe(passage)
  })

  it('cuts a longer passage at a word, with an ellipsis, inside 500 characters', () => {
    const words = 'word '.repeat(150).trim()
    const back = cardBackFromHighlight(words, null)
    expect(codePointCount(back)).toBeLessThanOrEqual(BACK_MAX)
    expect(back).toMatch(/ word…$/)
    expect(back).toBe(`${'word '.repeat(99)}word…`)
  })

  it('cuts at the last word before the limit, leaving out punctuation and space before the ellipsis', () => {
    const passage = `${'a'.repeat(490)} bcd, efghijklmnop`
    expect(cardBackFromHighlight(passage, null)).toBe(`${'a'.repeat(490)} bcd…`)
  })

  it('cuts a passage with no space in reach at the limit', () => {
    const back = cardBackFromHighlight('x'.repeat(800), null)
    expect(back).toBe(`${'x'.repeat(BACK_MAX - 1)}…`)
  })

  it('counts characters, not code units', () => {
    const back = cardBackFromHighlight('🙂'.repeat(800), null)
    expect(codePointCount(back)).toBe(BACK_MAX)
  })

  it('leaves out a note that doesn’t fit after the passage', () => {
    const passage = 'x'.repeat(480)
    expect(cardBackFromHighlight(passage, 'A note that is too long to fit here.')).toBe(passage)
    expect(cardBackFromHighlight(passage, 'Fits.')).toBe(`${passage}\nFits.`)
    expect(cardBackFromHighlight('word '.repeat(150), 'A note.')).toMatch(/word…$/)
  })
})
