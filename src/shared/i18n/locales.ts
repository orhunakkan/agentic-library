/** The language Folio's messages are written in, and the one a page falls back to. */
export const SOURCE_LOCALE = 'en'

/**
 * The pseudo-locale: English with every letter accented and each message about 30% longer (`lingui.config.ts`), for
 * finding text that was never marked for translation, or that a box cuts off. Never chosen from a browser's languages.
 */
export const PSEUDO_LOCALE = 'en-XA'

/**
 * The languages a reader is offered and a browser's languages may pick: a catalogue is shown only once its language is
 * here. A catalogue that isn't is held to the message checks alone, so a translation can land bit by bit, and must be
 * complete before its language is added (`tests/repo/i18n-translations.test.ts`).
 */
export const OFFERED_LOCALES: readonly string[] = ['en', 'es', 'de']

/** At most this many entries of an Accept-Language header are read; browsers send a handful. */
const MAX_ACCEPT_ENTRIES = 50

/** A BCP 47 language tag, loosely: a 2–3 letter language, then subtags of 1–8 letters or digits, 35 characters at most. */
export const isLocaleTag = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 35 && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(value)

const languageOf = (tag: string) => tag.split('-')[0] ?? tag

/** The tags an Accept-Language header asks for, most wanted first, leaving out the refused (q=0) and the wildcard. */
function requestedTags(header: string): string[] {
  return header
    .split(',')
    .slice(0, MAX_ACCEPT_ENTRIES)
    .map((entry, index) => {
      const [tag = '', ...params] = entry.trim().split(';')
      /** A quality that isn't a number reads as NaN, which drops the entry, as a header that can't be read should. */
      const quality = params.find((param) => /^\s*q\s*=/i.test(param))?.split('=')[1]
      return { tag: tag.trim(), quality: quality === undefined ? 1 : Number(quality.trim() || Number.NaN), index }
    })
    .filter((entry) => isLocaleTag(entry.tag) && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map((entry) => entry.tag)
}

/**
 * The locale in `available` that an Accept-Language header asks for, or null. Each entry, most wanted first, matches
 * a locale with the same tag, then its language alone (`de-AT` takes `de`), then another region of its language
 * (`pt` takes `pt-BR`); the first entry that matches at all decides.
 */
export function negotiateLocale(header: string | null, available: readonly string[]): string | null {
  if (!header) return null
  const lower = (tag: string) => tag.toLowerCase()
  for (const tag of requestedTags(header)) {
    const language = lower(languageOf(tag))
    const found =
      available.find((locale) => lower(locale) === lower(tag)) ??
      available.find((locale) => lower(locale) === language) ??
      available.find((locale) => lower(languageOf(locale)) === language)
    if (found) return found
  }
  return null
}

/**
 * The locale a page is shown in: the account's choice when it has a catalogue, then the browser's languages, then
 * English. `available` holds the locales a reader may be shown, so the pseudo-locale only where it's allowed.
 */
export function pickLocale({
  account,
  acceptLanguage,
  available,
}: {
  account: string | null
  acceptLanguage: string | null
  available: readonly string[]
}): string {
  if (account !== null && available.includes(account)) return account
  return (
    negotiateLocale(
      acceptLanguage,
      available.filter((locale) => locale !== PSEUDO_LOCALE),
    ) ?? SOURCE_LOCALE
  )
}

/** A locale's name in its own language, as a list of languages shows it: “English”, “Deutsch”, “Français”. */
export function localeName(locale: string): string {
  const name = new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
}

/**
 * A page's locale as Open Graph's `og:locale` spells it, language and region joined by `_`. Folio's English has always
 * said `en_US` there.
 */
export const ogLocale = (locale: string): string => (locale === SOURCE_LOCALE ? 'en_US' : locale.replaceAll('-', '_'))
