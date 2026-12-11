/**
 * A day as the journal reads it, such as "Thursday, 3 December 2026" in `locale`: a calendar date, so the same in
 * every zone.
 */
export const dayLabel = (day: string, locale: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
