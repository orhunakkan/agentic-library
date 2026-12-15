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
  it('names each half step, one star alone in the singular', () => {
    expect(STAR_VALUES.map((stars) => english._(starLabel(stars, 'en')))).toEqual([
      '0.5 stars',
      '1 star',
      '1.5 stars',
      '2 stars',
      '2.5 stars',
      '3 stars',
      '3.5 stars',
      '4 stars',
      '4.5 stars',
      '5 stars',
    ])
  })

  it('writes a half as the page’s language does', () => {
    expect(english._(starLabel(4.5, 'fr'))).toBe('4,5 stars')
    expect(english._(ratingValue(4.5, 'fr'))).toBe('4,5 out of 5')
  })

  it('says the rating, or that there is none', () => {
    expect(english._(ratingValue(null, 'en'))).toBe('Not rated yet')
    expect(english._(ratingValue(4, 'en'))).toBe('4 out of 5')
    expect(english._(ratingValue(1, 'en'))).toBe('1 out of 5')
    expect(english._(ratingValue(3.5, 'en'))).toBe('3.5 out of 5')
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
      ratingValue(null, 'en-XA'),
      ratingValue(3.5, 'en-XA'),
      ...STAR_VALUES.map((stars) => starLabel(stars, 'en-XA')),
      ...(['signed_out', 'not_found', 'failed'] as const).map(problemMessage),
    ].map((message) => pseudo._(message))
    expect(untranslatedWords(texts)).toEqual([])
  })
})
