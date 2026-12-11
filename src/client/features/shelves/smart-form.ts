import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { NO_STATUS, STATUS_NAMES } from '~/client/features/reading-status/status-text'
import { STAR_VALUES } from '~/shared/ratings/ratings'
import { parseSmartRules, SMART_STATUSES, type SmartRules, type SmartStatus } from '~/shared/shelves/smart-rules'
import { starsOrMore } from './rules-text'

type RatingChoice = '' | 'unrated' | `${(typeof STAR_VALUES)[number]}`

/** The smart shelf dialog's fields as the reader leaves them: '' is "any" for the kind and the rating. */
export interface SmartForm {
  statuses: SmartStatus[]
  kind: '' | 'book' | 'article'
  author: string
  rating: RatingChoice
  audio: boolean
}

export const EMPTY_FORM: SmartForm = { statuses: [], kind: '', author: '', rating: '', audio: false }

export const STATUS_OPTIONS: readonly { value: SmartStatus; label: MessageDescriptor }[] = SMART_STATUSES.map(
  (value) => ({ value, label: value === 'none' ? NO_STATUS : STATUS_NAMES[value] }),
)

export const KIND_OPTIONS: readonly { value: SmartForm['kind']; label: MessageDescriptor }[] = [
  { value: '', label: msg`Books and articles` },
  { value: 'book', label: msg`Books` },
  { value: 'article', label: msg`Articles` },
]

export const RATING_OPTIONS: readonly { value: RatingChoice; label: MessageDescriptor }[] = [
  { value: '', label: msg`Any` },
  { value: 'unrated', label: msg`Unrated` },
  ...STAR_VALUES.map((stars) => ({ value: `${stars}` as const, label: starsOrMore(stars) })),
]

/** The rules the form asks for, read as the server reads them; null when it asks for none. */
export function rulesOf(form: SmartForm): SmartRules | null {
  const author = form.author.trim()
  return parseSmartRules({
    ...(form.statuses.length > 0 && { statuses: form.statuses }),
    ...(form.kind && { kind: form.kind }),
    ...(author && { author }),
    ...(form.rating && { rating: form.rating === 'unrated' ? 'unrated' : Number(form.rating) }),
    ...(form.audio && { audio: true }),
  })
}

/** The form filled in from a smart shelf's rules, for editing them. */
export function formOf(rules: SmartRules): SmartForm {
  return {
    statuses: rules.statuses ?? [],
    kind: rules.kind ?? '',
    author: rules.author ?? '',
    rating: rules.rating === undefined ? '' : `${rules.rating}`,
    audio: rules.audio === true,
  }
}
