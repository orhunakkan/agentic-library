import { formatDate } from '~/shared/i18n/intl-format'

/**
 * A day as the journal reads it, such as "Thursday, 3 December 2026", for a page in `locale`: a calendar date, so the
 * same in every zone.
 */
export const dayLabel = (day: string, locale: string) =>
  formatDate(locale, `${day}T00:00:00Z`, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
