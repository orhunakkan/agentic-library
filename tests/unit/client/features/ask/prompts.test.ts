import { describe, expect, it } from 'vitest'
import { menuHeading, PROMPTS_HINT, promptsFor } from '~/client/features/ask/prompts'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const prompts = [
  { id: 'a', name: 'A', appliesTo: 'pages' as const },
  { id: 'b', name: 'B', appliesTo: 'passage' as const },
  { id: 'c', name: 'C', appliesTo: 'pages' as const },
  { id: 'd', name: 'D', appliesTo: 'passage' as const },
]

describe('promptsFor', () => {
  it('lists the pages prompts without a quote and the passage prompts with one, in order', () => {
    expect(promptsFor(prompts, false).map((p) => p.id)).toEqual(['a', 'c'])
    expect(promptsFor(prompts, true).map((p) => p.id)).toEqual(['b', 'd'])
    expect(promptsFor([], true)).toEqual([])
  })
})

describe('menuHeading', () => {
  it('says what the prompts run on', () => {
    const english = testI18n('en')
    expect(english._(menuHeading(true))).toBe('For this passage')
    expect(english._(menuHeading(false))).toBe('For the pages you’ve read')
    expect(english._(PROMPTS_HINT)).toBe('Save your own prompts, like “Explain like I’m new”, to run here.')
  })

  it('is translated, as the hint under the suggestions is', () => {
    const pseudo = testI18n('en-XA')
    const shown = [menuHeading(true), menuHeading(false), PROMPTS_HINT].map((text) => pseudo._(text))
    expect(untranslatedWords(shown)).toEqual([])
  })
})
