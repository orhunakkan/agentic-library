import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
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
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/** A moment as a 24-hour clock time such as 14:05, in `timeZone` or else the device's own. */
export const timeOfDay = (at: string | number, timeZone?: string) =>
  new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone })

export function relativeTime(then: number, now: number): string {
  const ago = now - then
  if (ago < MINUTE) return 'just now'
  if (ago < HOUR) return relative.format(-Math.floor(ago / MINUTE), 'minute')
  if (ago < DAY) return relative.format(-Math.floor(ago / HOUR), 'hour')
  if (ago < 30 * DAY) return relative.format(-Math.floor(ago / DAY), 'day')
  const date = new Date(then)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  const format = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
  return `on ${format.format(date)}`
}
