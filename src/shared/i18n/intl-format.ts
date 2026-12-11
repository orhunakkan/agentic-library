import { intlLocale } from './intl-locale'
import { PSEUDO_LOCALE } from './locales'

const PLAIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const ACCENTED = [...'ÅƁÇĐÉƑĜĤÎĴĶĹṀÑÖƤǪŔŠŢÛṼŴẊÝŽåƀçđéƒĝĥîĵķĺḿñöƥʠŕšţûṽŵẋýž']

/**
 * Text Intl formatted for a page in `locale`. In the pseudo-locale its letters are accented, as the pseudo-locale's
 * messages are, so a date or number formatted in a fixed language rather than the page's shows up as plain English.
 */
export const inPage = (locale: string, text: string): string =>
  locale === PSEUDO_LOCALE ? text.replace(/[A-Za-z]/g, (letter) => ACCENTED[PLAIN.indexOf(letter)] ?? letter) : text

/** A date or time as a page in `locale` writes it. */
export const formatDate = (locale: string, when: Date | string | number, options: Intl.DateTimeFormatOptions) =>
  inPage(locale, new Intl.DateTimeFormat(intlLocale(locale), options).format(new Date(when)))

/** A number as a page in `locale` writes it. */
export const formatNumber = (locale: string, value: number, options?: Intl.NumberFormatOptions) =>
  inPage(locale, new Intl.NumberFormat(intlLocale(locale), options).format(value))

/** A day such as 5 Dec 2026, in UTC as `shortDate` writes it, for a page in `locale`. A bare date is that day. */
export const formatShortDate = (locale: string, when: Date | string) =>
  formatDate(locale, typeof when === 'string' && when.length === 10 ? `${when}T00:00:00Z` : when, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
