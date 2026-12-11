const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** What a note is called: its title, or the day it was made, written for `locale`, when it has none. */
export function noteName(note: { title: string | null; createdAt: string }, locale: string): string {
  if (note.title !== null) return note.title
  return new Date(note.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })
}

/** When a note was last edited: just now, or how long ago or on which day, written for a locale. */
export type EditedWhen = { kind: 'now' } | { kind: 'ago' | 'on'; text: string }

/**
 * When a note was last edited, as its card says it, written for `locale`: just now, how long ago within 30 days, or
 * the day, with its year when that isn't this year.
 */
export function editedWhen(updatedAt: string, now: number, locale: string): EditedWhen {
  const then = new Date(updatedAt).getTime()
  const ago = now - then
  if (ago < MINUTE) return { kind: 'now' }
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (ago < HOUR) return { kind: 'ago', text: relative.format(-Math.floor(ago / MINUTE), 'minute') }
  if (ago < DAY) return { kind: 'ago', text: relative.format(-Math.floor(ago / HOUR), 'hour') }
  if (ago < 30 * DAY) return { kind: 'ago', text: relative.format(-Math.floor(ago / DAY), 'day') }
  const date = new Date(then)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  const day = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
  return { kind: 'on', text: day.format(date) }
}
