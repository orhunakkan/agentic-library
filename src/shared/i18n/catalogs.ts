import { type I18n, type Messages, setupI18n } from '@lingui/core'
import { OFFERED_LOCALES, PSEUDO_LOCALE, SOURCE_LOCALE } from './locales'

/**
 * Each catalogue in `src/locales/`, compiled by Lingui's Vite plugin when imported, and loaded only when a page needs
 * it. A locale is offered once it has a catalogue and is in `OFFERED_LOCALES`.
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

/**
 * The locales a reader may be shown: each catalogue whose language is offered, with the pseudo-locale only where
 * `pseudo` allows it.
 */
export const readerLocales = (
  { pseudo }: { pseudo: boolean },
  catalogs: readonly string[] = CATALOG_LOCALES,
  offered: readonly string[] = OFFERED_LOCALES,
): string[] => catalogs.filter((locale) => (locale === PSEUDO_LOCALE ? pseudo : offered.includes(locale)))

/** `locale` when it has a catalogue, otherwise English. */
export const knownLocale = (locale: string | undefined): string =>
  locale !== undefined && CATALOG_LOCALES.includes(locale) ? locale : SOURCE_LOCALE

/** Each catalogue loaded so far, by locale, and the i18n instance made from it. */
const loaded = new Map<string, { messages: Messages; i18n: I18n }>()

/**
 * Loads a locale's compiled messages, English's for a locale with no catalogue, and keeps them for `pageI18n`. Each
 * catalogue is fetched once. A page carries only its locale: the server loads the catalogue before rendering, the
 * client entry (`src/client.tsx`) before hydrating, and the root route before a navigation shows another locale.
 */
export async function loadMessages(locale: string): Promise<Messages> {
  const known = knownLocale(locale)
  const kept = loaded.get(known)
  if (kept) return kept.messages
  const load = CATALOGS[known] ?? CATALOGS[SOURCE_LOCALE]
  if (!load) throw new Error('src/locales/en/messages.po is missing')
  const { messages } = await load()
  /**
   * One instance per locale, shared by every page in it: nothing changes an instance once it's made (Lingui's global
   * instance, which `activate` changes, is never used), so a server rendering several pages at once can share it.
   */
  if (!loaded.has(known))
    loaded.set(known, { messages, i18n: setupI18n({ locale: known, messages: { [known]: messages } }) })
  return messages
}

/** The locale the last page was shown in, for a page opened offline when its own catalogue is out of reach. */
let lastLocale: string | undefined

/**
 * The i18n instance for a page, from the locale the root route put in its context, once `loadMessages` has loaded
 * it. Route `head` functions, which render outside React, translate titles with it. Without a locale, as when the root
 * route itself failed, or before its catalogue is loaded, it's English.
 */
export function pageI18n(context: { locale?: string }): I18n {
  const page = loaded.get(knownLocale(context.locale))
  if (page) {
    lastLocale = page.i18n.locale
    return page.i18n
  }
  return loaded.get(SOURCE_LOCALE)?.i18n ?? setupI18n({ locale: SOURCE_LOCALE, messages: { [SOURCE_LOCALE]: {} } })
}

/**
 * The locale for a page opened offline, in `lang`, the language the reader last saw, with its catalogue loaded. The
 * catalogue is a chunk of its own, which may be out of reach offline: then the page keeps the last page's language.
 */
export async function offlinePage(
  lang: string | undefined,
  load: (locale: string) => Promise<Messages> = loadMessages,
): Promise<string> {
  const locale = knownLocale(lang)
  try {
    await load(locale)
    return locale
  } catch {
    return lastLocale ?? SOURCE_LOCALE
  }
}
