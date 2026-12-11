import { shortDate } from '~/shared/lib/site'
import { intlLocale } from './intl-locale'
import { PSEUDO_LOCALE, SOURCE_LOCALE } from './locales'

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

/**
 * A list as a page in `locale` joins it, such as “a, b or c” for a disjunction. In the pseudo-locale the words the
 * list adds are accented, as its messages are, and the items are left as they come.
 */
export const formatList = (locale: string, items: readonly string[], options: Intl.ListFormatOptions): string =>
  new Intl.ListFormat(intlLocale(locale), options)
    .formatToParts(items)
    .map((part) => (part.type === 'literal' ? inPage(locale, part.value) : part.value))
    .join('')

/**
 * A count as Folio's messages write it: in the page's digits, without grouping, so English writes 1440 as it always
 * has rather than 1,440. A plural's `#` groups thousands, so a message shows this instead and uses `plural` only to
 * choose its form.
 */
export const formatCount = (locale: string, count: number) => formatNumber(locale, count, { useGrouping: false })

/**
 * A day such as 5 Dec 2026, in UTC as `shortDate` writes it, for a page in `locale`. A bare date is that day. English
 * is `shortDate`'s own text, since ICU's en-GB writes September as “Sept” where Folio has always written “Sep”.
 */
export const formatShortDate = (locale: string, when: Date | string) =>
  locale === SOURCE_LOCALE
    ? shortDate(when)
    : formatDate(locale, typeof when === 'string' && when.length === 10 ? `${when}T00:00:00Z` : when, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
