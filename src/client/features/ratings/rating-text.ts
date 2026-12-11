import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { Stars } from '~/shared/ratings/ratings'
import type { RatingProblem } from './ratings-client'

export const RATING_LEGEND = msg`Your rating`
export const CLEAR_RATING = msg`Clear rating`
export const RATING_UNAVAILABLE = msg`Your rating couldn’t be loaded.`

export const starLabel = (stars: Stars): MessageDescriptor => msg`${plural(stars, { one: '# star', other: '# stars' })}`

export const ratingValue = (stars: Stars | null): MessageDescriptor =>
  stars === null ? msg`Not rated yet` : msg`${stars} out of 5`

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
