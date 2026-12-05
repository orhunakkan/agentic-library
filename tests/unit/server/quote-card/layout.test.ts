import { describe, expect, it } from 'vitest'
import { layoutQuote, MAX_LINES, oneLine, QUOTE_MAX } from '~/server/quote-card/layout'

/** A passage of exactly `count` characters, five-letter words ending in a "z". */
const words = (count: number) => `${'abcde '.repeat(Math.ceil(count / 6)).slice(0, count - 1)}z`

const shown = (lines: readonly string[]) => lines.filter(Boolean).join(' ')

describe('layoutQuote, its size', () => {
  it.each([
    [80, 64],
    [140, 64],
    [141, 52],
    [300, 52],
    [301, 44],
    [450, 44],
    [451, 38],
    [600, 38],
  ])('draws a %i-character passage at %i px', (length, fontSize) => {
    const passage = words(length)
    expect([...passage]).toHaveLength(length)
    expect(layoutQuote(passage).fontSize).toBe(fontSize)
  })

  it('keeps every word of a short passage, in order, on lines no wider than the card', () => {
    const passage = 'It is a truth universally acknowledged, that a single man in possession of a good fortune.'
    const { lines } = layoutQuote(passage)
    expect(lines.length).toBeGreaterThan(1)
    expect(shown(lines)).toBe(passage)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(26)
  })

  it('steps down a size when the passage’s own lines would run off the card', () => {
    const passage = Array.from({ length: 8 }, (_, i) => `Line ${i}.`).join('\n\n')
    const { lines, fontSize } = layoutQuote(passage)
    expect(fontSize).toBeLessThan(64)
    expect(lines).toHaveLength(15)
  })
})

describe('layoutQuote, a long passage', () => {
  it('shows a passage of exactly 600 characters whole', () => {
    const passage = words(QUOTE_MAX)
    const { lines } = layoutQuote(passage)
    expect(shown(lines)).toBe(passage)
    expect(lines.length).toBeLessThanOrEqual(MAX_LINES)
  })

  it('cuts a longer one at the last word break before 600 characters, and ends it with an ellipsis', () => {
    const passage = `${words(598)} abcdefgh more words after`
    const text = shown(layoutQuote(passage).lines)
    expect(text.endsWith(' abcz…')).toBe(true)
    expect([...text].length).toBeLessThanOrEqual(QUOTE_MAX)
    expect(text).not.toContain('abcdefgh')
  })
})

describe('layoutQuote, a long passage with few spaces', () => {
  it.each([
    ['Chinese after a heading', `第一章 ${'天'.repeat(700)}`],
    ['Japanese after a short paragraph', `短い段落。\n${'あ'.repeat(700)}`],
    ['a long address', `See https://example.com/${'a'.repeat(700)}`],
  ])('cuts %s between characters, not at a word break far back, filling the card', (_case, passage) => {
    const { lines } = layoutQuote(passage)
    expect(lines.join('').endsWith('…')).toBe(true)
    /** Wide characters fill the 16 lines before 600 of them; an address fits whole. */
    expect([...lines.join('')].length).toBeGreaterThan(300)
    expect(lines.length).toBeGreaterThanOrEqual(14)
  })

  it('cuts between graphemes, never inside one', () => {
    const family = '👨‍👩‍👧'
    const passage = `${'x'.repeat(598)}${family}${'y'.repeat(50)}`
    const text = layoutQuote(passage).lines.join('')
    expect(text.endsWith(`x${family}…`) || text.endsWith('x…')).toBe(true)
    expect(text).not.toMatch(/👨…|‍…/u)
  })
})

describe('layoutQuote, the passage’s own lines', () => {
  it('keeps its line breaks, with at most one blank line in a row', () => {
    const { lines } = layoutQuote('First line.\nSecond line.\n\n\n\nA new  paragraph.\r\n')
    expect(lines).toEqual(['First line.', 'Second line.', '', 'A new paragraph.'])
  })

  it('stops at 16 lines, the last ending with an ellipsis', () => {
    const passage = Array.from({ length: 30 }, (_, i) => `Line ${i}.`).join('\n')
    const { lines } = layoutQuote(passage)
    expect(lines).toHaveLength(MAX_LINES)
    expect(lines.at(-1)).toBe('Line 15.…')
  })

  it('ends on a line of text, not a blank one, when it is cut there', () => {
    const passage = Array.from({ length: 12 }, (_, i) => `Line ${i}.`).join('\n\n')
    const { lines } = layoutQuote(passage)
    expect(lines.at(-1)).toMatch(/…$/)
    expect(lines.length).toBeLessThanOrEqual(MAX_LINES)
  })
})

describe('layoutQuote, text with no spaces', () => {
  it('breaks a run of Chinese between characters, each line half as many characters as Latin', () => {
    const passage = '天下皆知美之為美斯惡已皆知善之為善斯不善已故有無相生難易相成長短相形高下相傾音聲相和前後相隨'
    const { lines, fontSize } = layoutQuote(passage)
    expect(fontSize).toBe(64)
    expect(lines.length).toBeGreaterThan(2)
    expect(lines.join('')).toBe(passage)
    for (const line of lines) expect([...line].length).toBeLessThanOrEqual(13)
  })

  it('breaks a long address by character, and keeps an emoji with its modifier', () => {
    const passage = `See https://example.com/${'a'.repeat(80)} 👍🏽`
    const { lines } = layoutQuote(passage)
    expect(lines.join('').replace(/\s/g, '')).toBe(passage.replace(/\s/g, ''))
    expect(lines.some((line) => line.includes('👍🏽'))).toBe(true)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(27)
  })
})

describe('oneLine', () => {
  it('keeps text that fits', () => {
    expect(oneLine('Pride and Prejudice', 30)).toBe('Pride and Prejudice')
  })

  it('cuts text that doesn’t at a word break, with an ellipsis', () => {
    expect(oneLine('The Life and Opinions of Tristram Shandy, Gentleman', 30)).toBe('The Life and Opinions of…')
  })

  it('cuts a word longer than the line by character', () => {
    expect(oneLine('Supercalifragilisticexpialidocious', 10)).toBe('Supercali…')
  })

  it('cuts by character a title whose only space is far back', () => {
    expect(oneLine(`第一章 ${'天'.repeat(40)}`, 38)).toBe(`第一章 ${'天'.repeat(15)}…`)
  })
})
