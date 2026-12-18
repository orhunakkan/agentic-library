import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { deviceText } from '~/client/lib/device-text'
import { relativeTimeText } from '~/client/lib/format'
import { pageLabelText } from '~/client/lib/page-label'
import { isNewer, type ReadingPlace } from '~/shared/sync/sync'

const UNKNOWN_DEVICE = 'Unknown device'

export function offerFor({
  account,
  currentHref,
  baseline,
  dismissedAt,
}: {
  account: ReadingPlace | null
  currentHref: string
  baseline: number
  dismissedAt: number
}): ReadingPlace | null {
  if (!account || account.href === currentHref) return null
  return isNewer(account.at, baseline) && isNewer(account.at, dismissedAt) ? account : null
}

/** Where the reader was on another device, and when, as one sentence in the page's language. */
export function offerText(i18n: I18n, place: ReadingPlace, now: number): string {
  const where = pageLabelText(i18n, place.label)
  const when = relativeTimeText(i18n, place.at, now)
  if (!place.device || place.device === UNKNOWN_DEVICE)
    return i18n._(msg`You were on ${where} on another device, ${when}.`)
  const device = deviceText(i18n, place.device)
  return i18n._(msg`You were on ${where} in ${device}, ${when}.`)
}
