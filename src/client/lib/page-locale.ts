import { browserStorage, readItem, removeKeys, writeItem } from './storage-keys'

/**
 * The locale of the last page this browser showed, kept so that a page opened offline from the service worker's shell,
 * which is prerendered in English, starts in the reader's language. It is the account's choice, so signing out
 * forgets it.
 */
const PAGE_LOCALE_KEY = 'page-locale'

export function rememberPageLocale(storage: Storage | null, locale: string): void {
  writeItem(storage, PAGE_LOCALE_KEY, locale)
}

export const rememberedPageLocale = (storage: Storage | null = browserStorage()): string | undefined =>
  readItem(storage, PAGE_LOCALE_KEY) ?? undefined

export function forgetPageLocale(storage: Storage | null): void {
  removeKeys(storage, (key) => key === PAGE_LOCALE_KEY)
}
