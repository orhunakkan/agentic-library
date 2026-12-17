import { describe, expect, it } from 'vitest'
import { markBlank } from '~/shared/quizzes/marking'

describe('markBlank', () => {
  it('forgives case, spaces around and between the words, and punctuation', () => {
    expect(markBlank('  george   KNIGHTLEY. ', ['George Knightley'])).toBe('right')
    expect(markBlank('self-taught', ['Self taught'])).toBe('right')
    expect(markBlank('“Highbury”', ['Highbury'])).toBe('right')
    expect(markBlank('ｅｍｍａ', ['Emma'])).toBe('right')
  })

  it('forgives accents, on either side, and a dotted capital İ', () => {
    expect(markBlank('Bronte', ['Brontë'])).toBe('right')
    expect(markBlank('café', ['cafe'])).toBe('right')
    expect(markBlank('istanbul', ['İstanbul'])).toBe('right')
  })

  it('forgives case in Turkish and German, where a letter changes with it', () => {
    for (const [given, accepted] of [
      ['ışık', 'Işık'],
      ['ırmak', 'Irmak'],
      ['ILIK', 'ılık'],
      ['STRASSE', 'Straße'],
      ['Strasse', 'Straße'],
      ['ΟΔΥΣΣΕΥΣ', 'Οδυσσεύς'],
    ] as const)
      expect(markBlank(given, [accepted]), given).toBe('right')
  })

  it('forgives punctuation left out as well as typed as a space', () => {
    for (const [given, accepted] of [
      ['USA', 'U.S.A.'],
      ['u s a', 'U.S.A.'],
      ['email', 'e-mail'],
      ['mothers', 'mother’s'],
      ['1000', '1,000'],
      ['1,000,000', '1000000'],
    ] as const)
      expect(markBlank(given, [accepted]), given).toBe('right')
  })

  it('keeps what punctuation says in a number', () => {
    for (const [given, accepted] of [
      ['-5', '5'],
      ['5', '-5'],
      ['35', '3.5'],
      ['15', '1,5'],
      ['12', '1/2'],
      ['191418', '1914-18'],
    ] as const)
      expect(markBlank(given, [accepted]), given).toBe('wrong')
    expect(markBlank('−5', ['-5'])).toBe('right')
    expect(markBlank('1914–18', ['1914-18'])).toBe('right')
  })

  it('compares an answer with no letter or digit, such as an operator, as it was typed', () => {
    expect(markBlank(' -> ', ['->'])).toBe('right')
    expect(markBlank('>', ['->'])).toBe('wrong')
    expect(markBlank('=', ['-='])).toBe('wrong')
  })

  it('drops one leading article when a word follows it', () => {
    expect(markBlank('the carriage', ['carriage'])).toBe('right')
    expect(markBlank('carriage', ['A carriage'])).toBe('right')
    expect(markBlank('an apple', ['apple'])).toBe('right')
    expect(markBlank('a', ['A'])).toBe('right')
    expect(markBlank('the', ['a'])).toBe('wrong')
  })

  it('takes any of the accepted answers', () => {
    expect(markBlank('Mr Knightley', ['George Knightley', 'Mr Knightley'])).toBe('right')
    expect(markBlank('Mr Elton', ['George Knightley', 'Mr Knightley'])).toBe('wrong')
  })

  it('calls one slip in a long word close: a letter added, missing, changed or swapped', () => {
    for (const given of ['Knighttley', 'Knightly', 'Knightlay', 'Knihgtley'])
      expect(markBlank(given, ['Knightley']), given).toBe('close')
    expect(markBlank('Knihgtly', ['Knightley'])).toBe('wrong')
  })

  it('prefers an exact answer to a close one', () => {
    expect(markBlank('closure', ['closures', 'closure'])).toBe('right')
  })

  it('takes no slip in a short word, a number or a word with a number', () => {
    expect(markBlank('Emms', ['Emma'])).toBe('wrong')
    expect(markBlank('scope', ['scopes'])).toBe('close')
    expect(markBlank('scopes', ['scope'])).toBe('wrong')
    expect(markBlank('1814', ['1815'])).toBe('wrong')
    expect(markBlank('chapter 12', ['chapter 13'])).toBe('wrong')
    expect(markBlank('chapter 1', ['chapter'])).toBe('wrong')
  })

  it('counts a slip in letters only, so another operator isn’t one', () => {
    expect(markBlank('operator+', ['operator<'])).toBe('wrong')
    expect(markBlank('operator', ['operator+'])).toBe('wrong')
  })

  it('counts a Korean syllable as one letter', () => {
    expect(markBlank('한군', ['한국'])).toBe('wrong')
  })

  it('keeps Hindi and Arabic vowel signs, which change the word', () => {
    expect(markBlank('किताब', ['किताब'])).toBe('right')
    expect(markBlank('कताब', ['किताब'])).toBe('wrong')
    expect(markBlank('كَتَبَ', ['كُتِبَ'])).toBe('wrong')
  })

  it('tells C# from C, and keeps the other signs that name things', () => {
    expect(markBlank('C', ['C#'])).toBe('wrong')
    expect(markBlank('c#', ['C#'])).toBe('right')
    expect(markBlank('*args', ['args'])).toBe('wrong')
  })

  it('compares an answer of punctuation alone as it was typed', () => {
    expect(markBlank(' ... ', ['...'])).toBe('right')
    expect(markBlank('..', ['...'])).toBe('wrong')
    expect(markBlank('!', ['Emma'])).toBe('wrong')
    expect(markBlank('', ['...'])).toBe('wrong')
  })
})
