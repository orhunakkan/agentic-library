import { describe, expect, it } from 'vitest'
import { bracketCitations, isSuperscriptCitation } from '~/shared/read-aloud/citations.ts'

const found = (text: string) => bracketCitations(text).map(({ start, end }) => text.slice(start, end))

describe('bracketCitations', () => {
  it.each(['[12]', '[3, 7]', '[3,7]', '[4–6]', '[4-6]', '[2; 9]', '[1, 4–6; 120]', '[ 8 ]'])('finds %s', (citation) => {
    expect(found(`Cats purr ${citation} at night.`)).toEqual([citation])
  })

  it('finds each citation of a text, next to each other or apart', () => {
    expect(found('One[1][2] two [3].')).toEqual(['[1]', '[2]', '[3]'])
  })

  it.each(['[2023]', '[a]', '[1a]', '[]', '[1,]', '[–3]', '[1 2]', '(12)', '[sic]', '[1'])('keeps %s', (text) => {
    expect(found(`Cats purr ${text} at night.`)).toEqual([])
  })
})

describe('isSuperscriptCitation', () => {
  it.each([
    'The word',
    'The word.',
    'a word,',
    '“A word”',
    '"A word"',
    'the cats’',
    '(a word)',
    'Sözcük',
    'Is it?',
    'Word…',
    '«Mot»',
  ])('takes a number after “%s” for a citation', (before) => {
    expect(isSuperscriptCitation('12', before)).toBe(true)
  })

  it.each(['12', '3, 7', '4–6', '[3]', '[4-6]', '*', '**', '†', '‡', '[*]', ' 5 '])(
    'takes %s after a word',
    (inner) => {
      expect(isSuperscriptCitation(inner, 'word')).toBe(true)
    },
  )

  it.each([
    ['6', '10'],
    ['2', 'x'],
    ['2', 'km'],
    ['2', 'a word '],
    ['1', ''],
    ['2', 'the x'],
  ])('keeps %s after “%s” as an exponent', (inner, before) => {
    expect(isSuperscriptCitation(inner, before)).toBe(false)
  })

  it.each(['th', 'n', '2n', '-1', '1234', 'TM', '', '[a]', '[3'])('keeps %s after a word', (inner) => {
    expect(isSuperscriptCitation(inner, 'word')).toBe(false)
  })
})
