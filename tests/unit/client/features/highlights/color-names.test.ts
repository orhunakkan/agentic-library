import { describe, expect, it } from 'vitest'
import { COLOR_MESSAGES, HIGHLIGHT_OF, STYLE_MESSAGES } from '~/client/features/highlights/color-names'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { HIGHLIGHT_STYLES } from '~/shared/highlights/styles'
import { testI18n } from '../../../../support/client/i18n'

const english = testI18n('en')

describe('COLOR_MESSAGES', () => {
  it('names each colour in English', () => {
    expect(HIGHLIGHT_COLORS.map((color) => english._(COLOR_MESSAGES[color]))).toEqual([
      'Yellow',
      'Green',
      'Blue',
      'Pink',
    ])
  })
})

describe('STYLE_MESSAGES', () => {
  it('names each style in English', () => {
    expect(HIGHLIGHT_STYLES.map((style) => english._(STYLE_MESSAGES[style]))).toEqual([
      'Fill',
      'Underline',
      'Strikethrough',
    ])
  })
})

describe('HIGHLIGHT_OF', () => {
  it('says which colour a highlight is and how it is drawn, before its passage', () => {
    const phrases = HIGHLIGHT_STYLES.map((style) =>
      HIGHLIGHT_COLORS.map((color) => english._(HIGHLIGHT_OF[style][color])),
    )
    expect(phrases).toEqual([
      ['Yellow highlight:', 'Green highlight:', 'Blue highlight:', 'Pink highlight:'],
      ['Yellow underline:', 'Green underline:', 'Blue underline:', 'Pink underline:'],
      ['Yellow strikethrough:', 'Green strikethrough:', 'Blue strikethrough:', 'Pink strikethrough:'],
    ])
  })
})
