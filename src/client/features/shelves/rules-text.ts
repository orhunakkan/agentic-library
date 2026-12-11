import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { Stars } from '~/shared/ratings/ratings'
import { SMART_STATUSES, type SmartRules, type SmartStatus } from '~/shared/shelves/smart-rules'

/** Each status as a smart shelf's rules line names it, within a sentence. */
const STATUS_IN_RULES: Record<SmartStatus, MessageDescriptor> = {
  none: msg`no status`,
  to_read: msg`to read`,
  reading: msg`reading`,
  finished: msg`finished`,
  did_not_finish: msg`did not finish`,
}

/** A rating rule's stars, such as "4 stars or more"; no rating is above 5, so that is "5 stars". */
export const starsOrMore = (stars: Stars): MessageDescriptor =>
  stars === 5 ? msg`5 stars` : msg`${plural(stars, { one: '# star or more', other: '# stars or more' })}`

/** Any of `names`: "a", "a or b", "a, b or c". */
function either(names: readonly string[], i18n: I18n): string {
  const last = names.at(-1) ?? ''
  if (names.length < 2) return last
  const rest = names.slice(0, -1).join(', ')
  return i18n._(msg`${rest} or ${last}`)
}

function ratingPart(rating: 'unrated' | Stars, i18n: I18n): string {
  if (rating === 'unrated') return i18n._(msg`unrated`)
  const stars = i18n._(starsOrMore(rating))
  return i18n._(msg`rated ${stars}`)
}

/**
 * The line under a smart shelf's name, such as "Finished or did not finish · by Austen · has audiobook", in `i18n`'s
 * language, its first letter a capital.
 */
export function describeRules(rules: SmartRules, i18n: I18n): string {
  const parts: string[] = []
  if (rules.statuses) {
    const names = SMART_STATUSES.filter((s) => rules.statuses?.includes(s)).map((s) => i18n._(STATUS_IN_RULES[s]))
    parts.push(either(names, i18n))
  }
  const { author } = rules
  if (author !== undefined) parts.push(i18n._(msg`by ${author}`))
  if (rules.rating !== undefined) parts.push(ratingPart(rules.rating, i18n))
  if (rules.audio) parts.push(i18n._(msg`has audiobook`))
  if (rules.kind) parts.push(i18n._(rules.kind === 'article' ? msg`articles only` : msg`books only`))
  const line = parts.join(' · ')
  return line.charAt(0).toLocaleUpperCase(intlLocale(i18n.locale)) + line.slice(1)
}
