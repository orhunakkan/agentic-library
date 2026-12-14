import { useCallback, useEffect, useState } from 'react'
import { onSynced } from '~/client/features/sync/engine'
import { syncOutbox } from '~/client/features/sync/outbox'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import {
  changesSynced,
  DEFAULT_PREFS,
  FONT_FAMILIES,
  LEADING_VALUES,
  MEASURE_VALUES,
  MORE_CONTRAST_QUERY,
  PREFS_AT_KEY,
  PREFS_KEY,
  parsePrefs,
  pickSynced,
  type ReaderPrefs,
  type SiteLook,
} from './prefs'

/** How the site looks now: its dark class, and whether the system asks for more contrast. */
export function siteLook(): SiteLook {
  return {
    dark: document.documentElement.classList.contains('dark'),
    moreContrast: window.matchMedia(MORE_CONTRAST_QUERY).matches,
  }
}

function applyPrefs(prefs: ReaderPrefs) {
  const root = document.documentElement
  root.setAttribute('data-reader-theme', prefs.theme)
  root.setAttribute('data-reader-sidebar', prefs.sidebarHidden ? 'hidden' : 'shown')
  root.setAttribute('data-reader-ask', prefs.askOpen ? 'open' : 'closed')
  root.setAttribute('data-reader-layout', prefs.layout)
  root.style.setProperty('--reader-font', FONT_FAMILIES[prefs.font])
  root.style.setProperty('--reader-font-size', `${prefs.fontSize}px`)
  root.style.setProperty('--reader-leading', String(LEADING_VALUES[prefs.leading]))
  root.style.setProperty('--reader-measure', `${MEASURE_VALUES[prefs.measure]}px`)
}

export function useReaderPrefs() {
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS)

  useEffect(() => {
    const load = () => {
      const raw = readItem(browserStorage(), PREFS_KEY)
      const stored = parsePrefs(raw, siteLook())
      applyPrefs(stored)
      setPrefs(stored)
    }
    load()
    /** With nothing saved, the theme follows the system's contrast setting as it changes; a saved theme ignores it. */
    const contrast = window.matchMedia(MORE_CONTRAST_QUERY)
    contrast.addEventListener('change', load)
    const stopSync = onSynced((kinds) => {
      if (kinds.includes('settings')) load()
    })
    return () => {
      contrast.removeEventListener('change', load)
      stopSync()
    }
  }, [])

  const update = useCallback((patch: Partial<ReaderPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch }
      applyPrefs(next)
      writeItem(browserStorage(), PREFS_KEY, JSON.stringify(next))
      if (changesSynced(patch, current)) {
        const at = Date.now()
        writeItem(browserStorage(), PREFS_AT_KEY, String(at))
        syncOutbox.add({ values: pickSynced(next), at })
      }
      return next
    })
  }, [])

  return [prefs, update] as const
}
