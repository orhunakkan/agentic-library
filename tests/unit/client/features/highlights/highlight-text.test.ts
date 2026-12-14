import { describe, expect, it } from 'vitest'
import { COLOR_MESSAGES } from '~/client/features/highlights/color-names'
import { placeLabel, TAG_ERROR_MESSAGE } from '~/client/features/highlights/highlight-text'
import { pageLabel } from '~/shared/content/navigation'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('a highlight’s words', () => {
  it('says what a tag may be as the server’s check does', () => {
    expect(english._(TAG_ERROR_MESSAGE)).toBe(
      'Tags are single words of up to 32 letters, numbers, hyphens or underscores, ten at most.',
    )
  })

  it('leaves no English in the pseudo-locale', () => {
    const texts = [...HIGHLIGHT_COLORS.map((color) => pseudo._(COLOR_MESSAGES[color])), pseudo._(TAG_ERROR_MESSAGE)]
    expect(untranslatedWords(texts)).toEqual([])
  })
})

describe('placeLabel', () => {
  const places = [{ printedPage: 12 }, { chapterIndex: 2, page: 4 }] as const

  it('says a place in English just as the server labelled it', () => {
    for (const place of places) expect(placeLabel(english, pageLabel(place))).toBe(pageLabel(place))
  })

  it('says it in the page’s language', () => {
    expect(untranslatedWords(places.map((place) => placeLabel(pseudo, pageLabel(place))))).toEqual([])
  })

  it('leaves a label it doesn’t know as it is', () => {
    expect(placeLabel(pseudo, 'Love · p. 2')).toBe('Love · p. 2')
  })
})
