export type Day = string

const DAY_MS = 86_400_000

const DAY_FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/

export function isDay(value: unknown): value is Day {
  if (typeof value !== 'string') return false
  const match = DAY_FORMAT.exec(value)
  if (!match) return false
  const [, y, m, d] = match.map(Number) as [number, number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

const formats = new Map<string, Intl.DateTimeFormat>()

export function dayIn(date: Date, zone: string): Day {
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    formats.set(zone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

const clocks = new Map<string, Intl.DateTimeFormat>()

/** The wall-clock time in the zone at an instant, read as if it were UTC, in milliseconds. */
function wallClock(ms: number, zone: string): number {
  let format = clocks.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    clocks.set(zone, format)
  }
  const parts = new Map(format.formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)]))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
}

const HOUR_MS = 3_600_000

/**
 * The first instant of a local day in the zone: its midnight, found by correcting a UTC guess by the zone's offset.
 * When a DST transition skips or repeats local midnight (e.g. `America/Santiago` spring-forward), binary-searches for
 * the exact first millisecond whose local date is at least `day`.
 */
export function dayStartIn(day: Day, zone: string): Date {
  const midnight = utcOf(day)
  let guess = midnight
  for (let i = 0; i < 2; i++) guess += midnight - wallClock(guess, zone)
  if (dayIn(new Date(guess), zone) >= day && dayIn(new Date(guess - 1), zone) < day) return new Date(guess)

  let low = guess
  let high = guess
  while (dayIn(new Date(low), zone) >= day) low -= HOUR_MS
  while (dayIn(new Date(high), zone) < day) high += HOUR_MS
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2)
    if (dayIn(new Date(mid), zone) < day) low = mid
    else high = mid
  }
  return new Date(high)
}

const utcOf = (day: Day) => Date.parse(`${day}T00:00:00Z`)
const dayOf = (ms: number): Day => new Date(ms).toISOString().slice(0, 10)

export const addDays = (day: Day, n: number): Day => dayOf(utcOf(day) + n * DAY_MS)

export const daysBetween = (a: Day, b: Day): number => Math.round((utcOf(b) - utcOf(a)) / DAY_MS)

export const weekdayOf = (day: Day): number => new Date(utcOf(day)).getUTCDay()

const ZONE_CHARS = /^[A-Za-z0-9_+\-/]{1,64}$/

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !ZONE_CHARS.test(value) || value.includes('..')) return false
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value })
    return true
  } catch {
    return false
  }
}
