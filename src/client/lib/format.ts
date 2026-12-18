import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { formatDate, inPage } from '~/shared/i18n/intl-format'
import { intlLocale } from '~/shared/i18n/intl-locale'

export function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** A length to the minute, at least one, as whole hours and the minutes left over. */
function hoursAndMinutes(ms: number): { hours: number; minutes: number } {
  const totalMinutes = Math.max(1, Math.floor(ms / 60_000))
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 }
}

export function formatDuration(ms: number): string {
  const { hours, minutes } = hoursAndMinutes(ms)
  if (hours === 0) return `${minutes} min`
  return minutes === 0 ? `${hours} hr` : `${hours} hr ${minutes} min`
}

/** `formatDuration`'s length in the page's language: "45 min", "2 hr" or "1 hr 5 min" in English. */
export function lengthText(i18n: I18n, ms: number): string {
  const { hours, minutes } = hoursAndMinutes(ms)
  if (hours === 0) return i18n._(msg`${minutes} min`)
  return minutes === 0 ? i18n._(msg`${hours} hr`) : i18n._(msg`${hours} hr ${minutes} min`)
}

export function formatClock(ms: number, options: { remaining?: boolean } = {}): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const clock = hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${pad2(minutes)}:${pad2(seconds)}`
  return options.remaining ? `−${clock}` : clock
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * How long ago `then` was, in the page's language: “just now” under a minute, then minutes, hours and days as
 * `Intl.RelativeTimeFormat` says them (“yesterday”), then the day itself from 30 days, with the year when it was
 * another year.
 */
export function relativeTimeText(i18n: I18n, then: number, now: number): string {
  const ago = now - then
  if (ago < MINUTE) return i18n._(msg`just now`)
  const relative = (value: number, unit: Intl.RelativeTimeFormatUnit) =>
    inPage(i18n.locale, new Intl.RelativeTimeFormat(intlLocale(i18n.locale), { numeric: 'auto' }).format(value, unit))
  if (ago < HOUR) return relative(-Math.floor(ago / MINUTE), 'minute')
  if (ago < DAY) return relative(-Math.floor(ago / HOUR), 'hour')
  if (ago < 30 * DAY) return relative(-Math.floor(ago / DAY), 'day')
  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear()
  const date = formatDate(i18n.locale, then, {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
  return i18n._(msg`on ${date}`)
}
