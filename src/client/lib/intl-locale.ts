import { useLingui } from '@lingui/react'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'

/**
 * The locale to format a page's dates and numbers in, for `Intl` and `toLocale…String`: the page's own, except that
 * Folio's English writes dates as British English does, "3 Dec 2026", as it always has.
 */
export const intlLocale = (locale: string): string => (locale === SOURCE_LOCALE ? 'en-GB' : locale)

/** The locale to format dates and numbers in on this page. */
export function useIntlLocale(): string {
  return intlLocale(useLingui().i18n.locale)
}
