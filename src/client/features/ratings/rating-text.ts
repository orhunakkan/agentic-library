import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatNumber } from '~/shared/i18n/intl-format'
import type { Stars } from '~/shared/ratings/ratings'
import type { RatingProblem } from './ratings-client'

export const RATING_LEGEND = msg`Your rating`
export const CLEAR_RATING = msg`Clear rating`
export const RATING_UNAVAILABLE = msg`Your rating couldn’t be loaded.`

/** A rating as a page in `locale` writes it, such as 4.5 in English and 4,5 in French. */
const starCount = (stars: Stars, locale: string) => formatNumber(locale, stars, { maximumFractionDigits: 1 })

export function starLabel(stars: Stars, locale: string): MessageDescriptor {
  const count = starCount(stars, locale)
  return msg`${plural(stars, { one: `${count} star`, other: `${count} stars` })}`
}

export function ratingValue(stars: Stars | null, locale: string): MessageDescriptor {
  if (stars === null) return msg`Not rated yet`
  const count = starCount(stars, locale)
  return msg`${count} out of 5`
}

export function problemMessage(problem: RatingProblem): MessageDescriptor {
  switch (problem) {
    case 'signed_out':
      return msg`Your session ended.`
    case 'not_found':
      return msg`This book is no longer available.`
    default:
      return msg`Couldn’t save your rating. Try again.`
  }
}
