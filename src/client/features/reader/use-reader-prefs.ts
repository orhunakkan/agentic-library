import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { onSynced } from '~/client/features/sync/engine'
import { syncOutbox } from '~/client/features/sync/outbox'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import { inlineTokens, rememberCustomTokens, THEME_TOKENS } from './custom-theme'
import { NO_OWN_FONT, ownFont, readOwnFont } from './own-font'
import {
  changesSynced,
  DEFAULT_PREFS,
  FONT_FACES,
  MORE_CONTRAST_QUERY,
  PREFS_AT_KEY,
  PREFS_KEY,
  parsePrefs,
  pickSynced,
  type ReaderPrefs,
  siteLook,
  textVariables,
} from './prefs'

/** `verticalBook` says whether the book open is a vertical one, which always reads in pages while it is set so. */
function applyPrefs(prefs: ReaderPrefs, verticalBook: boolean) {
  const root = document.documentElement
  root.setAttribute('data-reader-theme', prefs.theme)
  root.setAttribute('data-reader-sidebar', prefs.sidebarHidden ? 'hidden' : 'shown')
  root.setAttribute('data-reader-ask', prefs.askOpen ? 'open' : 'closed')
  root.setAttribute('data-reader-layout', verticalBook && prefs.vertical ? 'pages' : prefs.layout)
  root.setAttribute('data-reader-vertical', prefs.vertical ? 'on' : 'off')
  root.setAttribute('data-reader-face', FONT_FACES[prefs.font])
  root.setAttribute('data-reader-eink', prefs.eink ? 'on' : 'off')
  for (const [name, value] of Object.entries(textVariables(prefs, readOwnFont(browserStorage()))))
    root.style.setProperty(name, value)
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

const savedPrefs = () => parsePrefs(readItem(browserStorage(), PREFS_KEY), siteLook())

const subscribeToOwnFont = (listener: () => void) => ownFont().subscribe(listener)
const ownFontView = () => ownFont().view()
const noOwnFont = () => NO_OWN_FONT

/**
 * The reading settings, how to change them, and the reader's own font as it stands on this page: none, loading, ready,
 * or missing when its file is gone. `verticalBook` is whether the book open is a vertical one (see applyPrefs).
 */
export function useReaderPrefs(verticalBook = false) {
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS)
  const own = useSyncExternalStore(subscribeToOwnFont, ownFontView, noOwnFont)

  /** Before the first paint, as the text is hidden until the font is there. The boot script may have begun already. */
  useLayoutEffect(() => {
    if (savedPrefs().ownFont) void ownFont().load({ hide: true })
  }, [])

  /**
   * A font that replaces another can have other weights, and one removed has none, so the page is set again with it.
   * Declared before whatever lays the page out again after the same change, which then measures it as it will be.
   */
  useLayoutEffect(() => {
    if (own.revision > 0) applyPrefs(savedPrefs(), verticalBook)
  }, [own.revision, verticalBook])

  useEffect(() => {
    const load = () => {
      const stored = savedPrefs()
      applyPrefs(stored, verticalBook)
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
  }, [verticalBook])

  const update = useCallback(
    (patch: Partial<ReaderPrefs>) => {
      setPrefs((current) => {
        const next = { ...current, ...patch }
        applyPrefs(next, verticalBook)
        writeItem(browserStorage(), PREFS_KEY, JSON.stringify(next))
        if (changesSynced(patch, current)) {
          const at = Date.now()
          writeItem(browserStorage(), PREFS_AT_KEY, String(at))
          syncOutbox.add({ values: pickSynced(next), at })
        }
        return next
      })
    },
    [verticalBook],
  )

  return [prefs, update, own] as const
}
