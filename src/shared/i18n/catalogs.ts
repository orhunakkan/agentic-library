import { type I18n, type Messages, setupI18n } from '@lingui/core'
import { isObject } from '../lib/json-shape'
import { PSEUDO_LOCALE, SOURCE_LOCALE } from './locales'

/**
 * Each catalogue in `src/locales/`, compiled by Lingui's Vite plugin when imported, and loaded only when a page needs
 * it. A locale is offered once its folder has a catalogue, so adding a translation needs no change here.
 */
const CATALOGS: Record<string, () => Promise<{ messages: Messages }>> = Object.fromEntries(
  Object.entries(import.meta.glob<{ messages: Messages }>('../../locales/*/messages.po')).map(([path, load]) => [
    path.split('/').at(-2),
    load,
  ]),
)

/** The locales with a catalogue, English first. */
export const CATALOG_LOCALES: readonly string[] = [
  SOURCE_LOCALE,
  ...Object.keys(CATALOGS)
    .filter((locale) => locale !== SOURCE_LOCALE)
    .sort(),
]

/** The locales a reader may be shown: every catalogue, with the pseudo-locale only where `pseudo` allows it. */
export const readerLocales = ({ pseudo }: { pseudo: boolean }): string[] =>
  CATALOG_LOCALES.filter((locale) => pseudo || locale !== PSEUDO_LOCALE)

/** `locale` when it has a catalogue, otherwise English. */
export const knownLocale = (locale: string | undefined): string =>
  locale !== undefined && CATALOG_LOCALES.includes(locale) ? locale : SOURCE_LOCALE

/** A locale's compiled messages; English's for a locale with no catalogue. */
export async function loadMessages(locale: string): Promise<Messages> {
  const load = CATALOGS[knownLocale(locale)] ?? CATALOGS[SOURCE_LOCALE]
  if (!load) throw new Error('src/locales/en/messages.po is missing')
  return (await load()).messages
}

/**
 * A locale's compiled messages as JSON text, for the root route to send with the page: TanStack won't send Lingui's
 * own type, which leaves a token's format `unknown`.
 */
export const loadPageMessages = async (locale: string): Promise<string> => JSON.stringify(await loadMessages(locale))

/**
 * Messages read back from `loadPageMessages`'s text: an object of compiled messages, each a string or an array of
 * tokens. Anything else reads as no messages, and the page shows message ids rather than failing.
 */
function parsePageMessages(text: string): Messages {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  if (!isObject(parsed)) return {}
  return Object.fromEntries(
    Object.entries(parsed).filter((entry): entry is [string, Messages[string]] => {
      const compiled = entry[1]
      return typeof compiled === 'string' || Array.isArray(compiled)
    }),
  )
}

/**
 * An i18n instance for one page, active in `locale`, from `loadPageMessages`'s text. Each page makes its own, so a
 * server rendering several readers' pages at once never shares Lingui's global instance between them.
 */
export const makeI18n = (locale: string, pageMessages: string): I18n =>
  setupI18n({ locale, messages: { [locale]: parsePageMessages(pageMessages) } })

/** The last page's i18n instance and what it was made from; a page's locale and messages rarely change. */
let lastPage: { locale: string; messages: string; i18n: I18n } | undefined

/**
 * The i18n instance for a page, from the locale and messages the root route put in its context, made once and kept
 * while they stay the same. Route `head` functions, which render outside React, translate titles with it. Without
 * them, as when the root route itself failed, it's English with no messages.
 */
export function pageI18n(context: { locale?: string; messages?: string }): I18n {
  const locale = context.locale ?? SOURCE_LOCALE
  const messages = context.messages ?? '{}'
  if (lastPage?.locale !== locale || lastPage.messages !== messages)
    lastPage = { locale, messages, i18n: makeI18n(locale, messages) }
  return lastPage.i18n
}

/**
 * The locale and messages for a page opened offline, in `lang`, the language the document was last shown in. The
 * catalogue is a chunk of its own, which a page that hydrated from the server's messages never fetched, so offline it
 * may be out of reach: then the page keeps the last page's language and messages rather than failing.
 */
export async function offlinePage(
  lang: string | undefined,
  load: (locale: string) => Promise<string> = loadPageMessages,
): Promise<{ locale: string; messages: string }> {
  const locale = knownLocale(lang)
  try {
    return { locale, messages: await load(locale) }
  } catch {
    return lastPage
      ? { locale: lastPage.locale, messages: lastPage.messages }
      : { locale: SOURCE_LOCALE, messages: '{}' }
  }
}
