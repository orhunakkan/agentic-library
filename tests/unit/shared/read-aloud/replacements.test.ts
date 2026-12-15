import { describe, expect, it } from 'vitest'
import type { SayGap } from '~/shared/read-aloud/alignment.ts'
import {
  compileReplacements,
  replacementGaps,
  replaceSpoken,
  type SpeechReplacement,
} from '~/shared/read-aloud/replacements.ts'

const NGUYEN = { phrase: 'Nguyen', say: 'win' }

const spoken = (text: string, ...list: SpeechReplacement[]) => replaceSpoken(text, compileReplacements(list))

function gaps(text: string, list: SpeechReplacement[], taken: SayGap[] = [], start = 0, end = text.length) {
  const rules = compileReplacements(list)
  if (!rules) throw new Error('no rules')
  return replacementGaps(text, start, end, rules, taken).map((gap) => [text.slice(gap.start, gap.end), gap.say])
}

describe('replaceSpoken', () => {
  it('says a word differently wherever it stands as a whole word, ignoring case', () => {
    expect(spoken('Nguyen met NGUYEN’s son (nguyen). Nguyens stay, and so does Nguyen2.', NGUYEN)).toBe(
      'win met win’s son (win). Nguyens stay, and so does Nguyen2.',
    )
  })

  it('takes the longest phrase that matches first', () => {
    expect(spoken('Van Nguyen and Nguyen', NGUYEN, { phrase: 'van nguyen', say: 'fun win' })).toBe('fun win and win')
  })

  it('takes the characters of a pattern literally, and those of its replacement', () => {
    expect(spoken('A.B is not AxB, and C++ costs $1', { phrase: 'a.b', say: '$&' }, { phrase: 'C++', say: '$1' })).toBe(
      '$& is not AxB, and $1 costs $1',
    )
  })

  it('leaves letters outside English alone at a word’s edges', () => {
    expect(spoken('café caf café Şile', { phrase: 'caf', say: 'x' }, { phrase: 'cafe', say: 'y' })).toBe(
      'café x café Şile',
    )
    expect(spoken('ŞILE şıle', { phrase: 'şile', say: 'shee-leh' })).toBe('shee-leh şıle')
  })

  it('finds a phrase with a Turkish İ, whose lower case is two characters', () => {
    expect(spoken('İstanbul, İSTANBUL', { phrase: 'İstanbul', say: 'is-tan-bull' })).toBe('is-tan-bull, is-tan-bull')
    expect(spoken('ŞİŞLİ, Şişli', { phrase: 'Şişli', say: 'shish-lee' })).toBe('shish-lee, shish-lee')
    expect(spoken('Şişli', { phrase: 'ŞİŞLİ', say: 'shish-lee' })).toBe('shish-lee')
  })

  it('finds a phrase across a line break', () => {
    expect(spoken('In New\n  York now', { phrase: 'new york', say: 'the city' })).toBe('In the city now')
  })

  it('takes a straight apostrophe for a curly one, and the other way', () => {
    expect(spoken("O’Brien and O'Brien", { phrase: "O'Brien", say: 'Oh Bryan' })).toBe('Oh Bryan and Oh Bryan')
    expect(spoken("O'Brien", { phrase: 'O’Brien', say: 'Oh Bryan' })).toBe('Oh Bryan')
  })

  it('says nothing for an empty replacement', () => {
    expect(spoken('Well ahem yes', { phrase: 'ahem', say: '' })).toBe('Well yes')
  })

  it('leaves the text as it is without rules', () => {
    expect(compileReplacements([])).toBeNull()
    expect(replaceSpoken('As  is', null)).toBe('As  is')
  })
})

describe('replacementGaps', () => {
  it('gives each match in the stretch as a gap, in the text’s offsets', () => {
    expect(gaps('Nguyen, Nguyen and Nguyen', [NGUYEN], [], 8)).toEqual([
      ['Nguyen', 'win'],
      ['Nguyen', 'win'],
    ])
    expect(gaps('Nguyen, Nguyen and Nguyen', [NGUYEN], [], 0, 14)).toHaveLength(2)
  })

  it('leaves alone a match over a citation, and finds a word right before one', () => {
    const text = 'New [1] York and Nguyen12 wrote'
    const citation = { start: 4, end: 7, say: '' }
    const note = { start: text.indexOf('12'), end: text.indexOf('12') + 2, say: '' }
    expect(
      gaps(text, [{ phrase: 'new york', say: 'x' }, { phrase: '1', say: 'one' }, NGUYEN], [citation, note]),
    ).toEqual([['Nguyen', 'win']])
  })
})
