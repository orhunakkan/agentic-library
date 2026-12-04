import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import { isObject } from '~/shared/lib/json-shape'
import { isTranslateLanguage, type TranslateLanguage } from '~/shared/lookup/languages'

export const LOOKUP_PREFS_KEY = 'lookup-prefs'

/** How a passage is translated: with the reader's own key (or endpoint), or by the browser on this device. */
export type TranslateEngine = 'key' | 'device'

interface Prefs {
  to: TranslateLanguage | null
  engine: TranslateEngine | null
}

function readPrefs(storage: Storage | null): Prefs {
  try {
    const value: unknown = JSON.parse(readItem(storage, LOOKUP_PREFS_KEY) ?? 'null')
    if (!isObject(value)) return { to: null, engine: null }
    return {
      to: isTranslateLanguage(value.to) ? value.to : null,
      engine: value.engine === 'key' || value.engine === 'device' ? value.engine : null,
    }
  } catch {
    return { to: null, engine: null }
  }
}

/** Stores the prefs, each only when chosen, so a store with one choice reads as it did before the other existed. */
function writePrefs(prefs: Prefs, storage: Storage | null): void {
  const { to, engine } = prefs
  writeItem(storage, LOOKUP_PREFS_KEY, JSON.stringify({ ...(engine ? { engine } : {}), ...(to ? { to } : {}) }))
}

export const readTarget = (storage: Storage | null = browserStorage()): TranslateLanguage | null =>
  readPrefs(storage).to

export function writeTarget(to: TranslateLanguage, storage: Storage | null = browserStorage()): void {
  writePrefs({ ...readPrefs(storage), to }, storage)
}

export const readEngine = (storage: Storage | null = browserStorage()): TranslateEngine | null =>
  readPrefs(storage).engine

export function writeEngine(engine: TranslateEngine, storage: Storage | null = browserStorage()): void {
  writePrefs({ ...readPrefs(storage), engine }, storage)
}
