import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'

/** The name `describeDevice` (`~/server/device`) gives a device it knows nothing of. */
export const UNKNOWN_DEVICE = 'Unknown device'

/**
 * A device as the server stored it in English, such as “Safari on iPhone” (`describeDevice`), in the page's language.
 * The browser's and the system's names stay as they are; a name of another form is shown as it is.
 */
export function deviceText(i18n: I18n, device: string): string {
  if (device === UNKNOWN_DEVICE) return i18n._(msg`Unknown device`)
  const [browser, os, ...rest] = device.split(' on ')
  if (browser && os && rest.length === 0) return i18n._(msg`${browser} on ${os}`)
  return device
}
