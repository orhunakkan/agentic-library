import { SOURCE_LOCALE } from './locales'

/**
 * The locale to give `Intl` and the `toLocale…String` calls for a page in `locale`. Folio's English writes dates and
 * numbers the British way, as in “9 Nov 2026”, so English is `en-GB`; every other locale is its own.
 */
export const intlLocale = (locale: string): string => (locale === SOURCE_LOCALE ? 'en-GB' : locale)
