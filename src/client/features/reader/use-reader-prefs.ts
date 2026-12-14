import { useCallback, useEffect, useState } from 'react'
import { onSynced } from '~/client/features/sync/engine'
import { syncOutbox } from '~/client/features/sync/outbox'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import { inlineTokens, rememberCustomTokens, THEME_TOKENS } from './custom-theme'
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
  siteLook,
  textFlow,
} from './prefs'

function applyPrefs(prefs: ReaderPrefs) {
  const root = document.documentElement
  root.setAttribute('data-reader-theme', prefs.theme)
  root.setAttribute('data-reader-sidebar', prefs.sidebarHidden ? 'hidden' : 'shown')
  root.setAttribute('data-reader-ask', prefs.askOpen ? 'open' : 'closed')
  root.setAttribute('data-reader-layout', prefs.layout)
  root.setAttribute('data-reader-eink', prefs.eink ? 'on' : 'off')
  root.style.setProperty('--reader-font', FONT_FAMILIES[prefs.font])
  root.style.setProperty('--reader-font-size', `${prefs.fontSize}px`)
  root.style.setProperty('--reader-leading', String(LEADING_VALUES[prefs.leading]))
  root.style.setProperty('--reader-measure', `${MEASURE_VALUES[prefs.measure]}px`)
  const flow = textFlow(prefs.justify)
  root.style.setProperty('--reader-align', flow.align)
  root.style.setProperty('--reader-hyphens', flow.hyphens)
  applyCustomTheme(prefs)
}

/**
 * Sets a custom theme's tokens inline on the page, and keeps them for the boot script to copy before the next load
 * draws; for any other theme, takes both away so app.css's block for it shows. While the e-ink display is on, the
 * tokens stay off the page, as inline tokens would beat app.css's black on white, but are kept for when it turns off.
 */
function applyCustomTheme(prefs: ReaderPrefs) {
  const root = document.documentElement
  const tokens = inlineTokens(prefs)
  for (const token of THEME_TOKENS) {
    if (tokens && !prefs.eink) root.style.setProperty(`--r-${token}`, tokens[token])
    else root.style.removeProperty(`--r-${token}`)
  }
  rememberCustomTokens(browserStorage(), tokens)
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
