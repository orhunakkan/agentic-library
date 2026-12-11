import { describe, expect, it } from 'vitest'
import { COLOR_MESSAGES, HIGHLIGHT_OF } from '~/client/features/highlights/color-names'
import { COLOR_NAMES, HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')

describe('COLOR_MESSAGES', () => {
  it('names each colour in English as COLOR_NAMES does', () => {
    for (const color of HIGHLIGHT_COLORS) expect(english._(COLOR_MESSAGES[color])).toBe(COLOR_NAMES[color])
  })
})

describe('HIGHLIGHT_OF', () => {
  it('says which colour a highlight is, before its passage', () => {
    expect(HIGHLIGHT_COLORS.map((color) => english._(HIGHLIGHT_OF[color]))).toEqual([
      'Yellow highlight:',
      'Green highlight:',
      'Blue highlight:',
      'Pink highlight:',
    ])
  })
})
