import { describe, expect, it } from 'vitest'
import {
  CLEAR_RATING,
  problemMessage,
  RATING_LEGEND,
  RATING_UNAVAILABLE,
  ratingValue,
  starLabel,
} from '~/client/features/ratings/rating-text'
import { STAR_VALUES } from '~/shared/ratings/ratings'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('rating text', () => {
  it('names each star', () => {
    expect(STAR_VALUES.map((stars) => english._(starLabel(stars)))).toEqual([
      '1 star',
      '2 stars',
      '3 stars',
      '4 stars',
      '5 stars',
    ])
  })

  it('says the rating, or that there is none', () => {
    expect(english._(ratingValue(null))).toBe('Not rated yet')
    expect(english._(ratingValue(4))).toBe('4 out of 5')
    expect(english._(ratingValue(1))).toBe('1 out of 5')
  })

  it('says what went wrong in the reader’s words', () => {
    expect(english._(problemMessage('signed_out'))).toBe('Your session ended.')
    expect(english._(problemMessage('not_found'))).toBe('This book is no longer available.')
    expect(english._(problemMessage('failed'))).toBe('Couldn’t save your rating. Try again.')
    expect(english._(problemMessage('offline'))).toBe('Couldn’t save your rating. Try again.')
  })

  it('has the control’s fixed words', () => {
    expect([RATING_LEGEND, CLEAR_RATING, RATING_UNAVAILABLE].map((m) => english._(m))).toEqual([
      'Your rating',
      'Clear rating',
      'Your rating couldn’t be loaded.',
    ])
  })

  it('leaves no English in the pseudo-locale', () => {
    const texts = [
      RATING_LEGEND,
      CLEAR_RATING,
      RATING_UNAVAILABLE,
      ratingValue(null),
      ratingValue(3),
      ...STAR_VALUES.map(starLabel),
      ...(['signed_out', 'not_found', 'failed'] as const).map(problemMessage),
    ].map((message) => pseudo._(message))
    expect(untranslatedWords(texts)).toEqual([])
  })
})
