import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { customTokens, DEFAULT_CUSTOM, THEME_TOKENS } from '~/client/features/reader/custom-theme'
import { NO_OWN_FONT, OWN_FONT_CACHE, OWN_FONT_KEY, ownFont } from '~/client/features/reader/own-font'
import {
  CUSTOM_TOKENS_KEY,
  DEFAULT_PREFS,
  FONT_FAMILIES,
  PREFS_AT_KEY,
  PREFS_KEY,
  type ReaderPrefs,
} from '~/client/features/reader/prefs'
import { useReaderPrefs } from '~/client/features/reader/use-reader-prefs'
import type { SyncKind } from '~/client/features/sync/engine'
import { useMoreContrast } from '../../../../support/client/more-contrast'
import { mountHook } from '../../../../support/client/mount'
import { fontFile } from '../../../../support/client/own-font'

/** Who listens for a sync's changes, so a test can bring one in as the sync engine would. */
const synced = vi.hoisted(() => ({ listeners: new Set<(kinds: readonly SyncKind[]) => void>() }))
vi.mock('~/client/features/sync/engine', () => ({
  onSynced: (listener: (kinds: readonly SyncKind[]) => void) => {
    synced.listeners.add(listener)
    return () => {
      synced.listeners.delete(listener)
    }
  },
}))

/** The queue of changes for the server; the test only checks what the hook puts on it. */
const outbox = vi.hoisted(() => ({ add: vi.fn() }))
vi.mock('~/client/features/sync/outbox', () => ({ syncOutbox: outbox }))

const root = document.documentElement

const sepiaPrefs: ReaderPrefs = {
  theme: 'sepia',
  font: 'atkinson',
  ownFont: false,
  fontSize: 23,
  leading: 'relaxed',
  measure: 'wide',
  layout: 'scroll',
  progress: 'time',
  sidebarHidden: true,
  askOpen: true,
  justify: false,
  custom: null,
  eink: false,
  spread: true,
  vertical: false,
  ruler: true,
  weight: 'light',
  letterSpacing: 'wide',
  wordSpacing: 'wider',
  margins: 'wide',
}

const store = (prefs: ReaderPrefs) => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))

const bringInSync = (kinds: readonly SyncKind[]) => {
  for (const listener of synced.listeners) listener(kinds)
}

/** What the hook stored, read back as the unknown it is. */
const storedPrefs = (): unknown => JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')

/** Takes the stored settings and what the hook put on the page away, before each test and after it. */
function clearPrefs() {
  localStorage.removeItem(PREFS_KEY)
  localStorage.removeItem(PREFS_AT_KEY)
  localStorage.removeItem(CUSTOM_TOKENS_KEY)
  for (const token of THEME_TOKENS) root.style.removeProperty(`--r-${token}`)
  root.classList.remove('dark')
  for (const name of [
    'data-reader-theme',
    'data-reader-sidebar',
    'data-reader-ask',
    'data-reader-layout',
    'data-reader-eink',
  ])
    root.removeAttribute(name)
  for (const name of [
    '--reader-font',
    '--reader-font-size',
    '--reader-leading',
    '--reader-measure',
    '--reader-align',
    '--reader-hyphens',
    '--reader-weight',
    '--reader-letter-spacing',
    '--reader-word-spacing',
    '--reader-margin',
  ])
    root.style.removeProperty(name)
}

beforeEach(() => {
  clearPrefs()
  return clearPrefs
})

describe('useReaderPrefs', () => {
  it('starts from the defaults in the site’s own light or dark, when nothing is stored', async () => {
    const light = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(light.current[0]).toEqual(DEFAULT_PREFS))
    expect(root.getAttribute('data-reader-theme')).toBe('light')
    light.unmount()

    root.classList.add('dark')
    const dark = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(dark.current[0]).toEqual({ ...DEFAULT_PREFS, theme: 'dark' }))
    expect(root.getAttribute('data-reader-theme')).toBe('dark')
  })

  it('starts in white on black when the system asks for more contrast and nothing is stored, and follows the setting', async () => {
    await useMoreContrast()
    root.classList.add('dark')
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0]).toEqual({ ...DEFAULT_PREFS, theme: 'contrast-dark' }))
    expect(root.getAttribute('data-reader-theme')).toBe('contrast-dark')

    await useMoreContrast(false)
    await vi.waitFor(() => expect(hook.current[0].theme).toBe('dark'))
    expect(root.getAttribute('data-reader-theme')).toBe('dark')

    await useMoreContrast()
    await vi.waitFor(() => expect(hook.current[0].theme).toBe('contrast-dark'))
  })

  it('starts in black on white when the site is light and the system asks for more contrast', async () => {
    await useMoreContrast()
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0].theme).toBe('contrast-light'))
  })

  it('keeps a stored theme whatever the system’s contrast setting', async () => {
    store(sepiaPrefs)
    await useMoreContrast()
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0]).toEqual(sepiaPrefs))

    await useMoreContrast(false)
    await useMoreContrast()
    expect(hook.current[0].theme).toBe('sepia')
    expect(root.getAttribute('data-reader-theme')).toBe('sepia')
  })

  it('starts from the stored settings, and puts them on the page', async () => {
    store(sepiaPrefs)
    const hook = mountHook(useReaderPrefs, undefined)

    await vi.waitFor(() => expect(hook.current[0]).toEqual(sepiaPrefs))
    expect(root.getAttribute('data-reader-theme')).toBe('sepia')
    expect(root.getAttribute('data-reader-sidebar')).toBe('hidden')
    expect(root.getAttribute('data-reader-ask')).toBe('open')
    expect(root.getAttribute('data-reader-layout')).toBe('scroll')
    expect(root.getAttribute('data-reader-eink')).toBe('off')
    expect(root.style.getPropertyValue('--reader-font')).toContain('Atkinson Hyperlegible Next Variable')
    expect(root.style.getPropertyValue('--reader-font-size')).toBe('23px')
    expect(root.style.getPropertyValue('--reader-leading')).toBe('2.15')
    expect(root.style.getPropertyValue('--reader-measure')).toBe('780px')
    expect(root.style.getPropertyValue('--reader-align')).toBe('start')
    expect(root.style.getPropertyValue('--reader-hyphens')).toBe('manual')
    expect(root.style.getPropertyValue('--reader-weight')).toBe('300')
    expect(root.style.getPropertyValue('--reader-letter-spacing')).toBe('0.06em')
    expect(root.style.getPropertyValue('--reader-word-spacing')).toBe('0.16em')
    expect(root.style.getPropertyValue('--reader-margin')).toBe('1.75')
  })

  it('reads a vertical book in pages whatever layout is saved, until vertical text is turned off here', async () => {
    store({ ...sepiaPrefs, vertical: true })
    const hook = mountHook(useReaderPrefs, true)
    await vi.waitFor(() => expect(hook.current[0].layout).toBe('scroll'))
    expect(root.getAttribute('data-reader-layout')).toBe('pages')
    expect(root.getAttribute('data-reader-vertical')).toBe('on')
    expect(root.getAttribute('data-reader-face')).toBe('sans')

    hook.current[1]({ vertical: false })
    await vi.waitFor(() => expect(root.getAttribute('data-reader-layout')).toBe('scroll'))
    expect(root.getAttribute('data-reader-vertical')).toBe('off')
    expect(outbox.add).not.toHaveBeenCalled()

    /** Then a horizontal book opens, which scrolls as saved. */
    hook.current[1]({ vertical: true, font: 'literata' })
    await vi.waitFor(() => expect(root.getAttribute('data-reader-layout')).toBe('pages'))
    expect(root.getAttribute('data-reader-face')).toBe('serif')
    hook.rerender(false)
    await vi.waitFor(() => expect(root.getAttribute('data-reader-layout')).toBe('scroll'))
  })

  it.each([
    [{ weight: 'bold' }, '--reader-weight', '600'],
    [{ letterSpacing: 'wider' }, '--reader-letter-spacing', '0.12em'],
    [{ wordSpacing: 'wide' }, '--reader-word-spacing', '0.08em'],
    [{ margins: 'narrow' }, '--reader-margin', '0.5'],
  ] as const)('puts %o on the page and in storage, and sends nothing', async (patch, variable, value) => {
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0]).toEqual(DEFAULT_PREFS))

    hook.current[1](patch)

    await vi.waitFor(() => expect(hook.current[0]).toMatchObject(patch))
    expect(root.style.getPropertyValue(variable)).toBe(value)
    expect(storedPrefs()).toEqual({ ...DEFAULT_PREFS, ...patch })
    expect(localStorage.getItem(PREFS_AT_KEY)).toBeNull()
    expect(outbox.add).not.toHaveBeenCalled()
  })

  it('shows, stores and applies a change, and sends a synced one to the server with its time', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_750_000_000_000)
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0]).toEqual(DEFAULT_PREFS))

    hook.current[1]({ theme: 'sepia' })

    await vi.waitFor(() => expect(hook.current[0].theme).toBe('sepia'))
    expect(root.getAttribute('data-reader-theme')).toBe('sepia')
    expect(storedPrefs()).toEqual({ ...DEFAULT_PREFS, theme: 'sepia' })
    expect(localStorage.getItem(PREFS_AT_KEY)).toBe('1750000000000')
    expect(outbox.add).toHaveBeenCalledExactlyOnceWith({
      values: { theme: 'sepia', font: 'literata', leading: 'normal', measure: 'normal' },
      at: 1_750_000_000_000,
    })
  })

  it('keeps a change this device alone uses off the server', async () => {
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0]).toEqual(DEFAULT_PREFS))

    hook.current[1]({ fontSize: 25, sidebarHidden: true })

    await vi.waitFor(() => expect(hook.current[0]).toMatchObject({ fontSize: 25, sidebarHidden: true }))
    expect(root.style.getPropertyValue('--reader-font-size')).toBe('25px')
    expect(root.getAttribute('data-reader-sidebar')).toBe('hidden')
    expect(storedPrefs()).toMatchObject({ fontSize: 25 })
    expect(localStorage.getItem(PREFS_AT_KEY)).toBeNull()
    expect(outbox.add).not.toHaveBeenCalled()
  })

  describe('a custom theme', () => {
    const custom = { paper: '#fdf6e3', ink: '#073642' }
    /** The `--r-*` tokens set on the page's root, by name. */
    const inlineTokens = () =>
      Object.fromEntries(
        THEME_TOKENS.map((token) => [token, root.style.getPropertyValue(`--r-${token}`)]).filter(([, value]) => value),
      )
    const storedTokens = (): unknown => JSON.parse(localStorage.getItem(CUSTOM_TOKENS_KEY) ?? 'null')

    it('sets each token from the reader’s colours on the page, keeps them for the next load, and syncs them', async () => {
      const hook = mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(hook.current[0]).toEqual(DEFAULT_PREFS))

      hook.current[1]({ theme: 'custom', custom })

      await vi.waitFor(() => expect(root.getAttribute('data-reader-theme')).toBe('custom'))
      expect(inlineTokens()).toEqual(customTokens(custom))
      expect(storedTokens()).toEqual(customTokens(custom))
      expect(outbox.add).toHaveBeenLastCalledWith(
        expect.objectContaining({ values: expect.objectContaining({ theme: 'custom', custom }) }),
      )
    })

    it('starts from the light theme’s paper and ink when no colours were chosen', async () => {
      store({ ...DEFAULT_PREFS, theme: 'custom' })
      mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(inlineTokens()).toEqual(customTokens(DEFAULT_CUSTOM)))
    })

    it('takes the tokens off the page while the e-ink display is on, and puts them back when it turns off', async () => {
      store({ ...DEFAULT_PREFS, theme: 'custom', custom })
      const hook = mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(inlineTokens()).toEqual(customTokens(custom)))

      hook.current[1]({ eink: true })

      await vi.waitFor(() => expect(root.getAttribute('data-reader-eink')).toBe('on'))
      expect(inlineTokens()).toEqual({})
      expect(root.getAttribute('data-reader-theme')).toBe('custom')
      expect(storedTokens(), 'kept for when e-ink turns off').toEqual(customTokens(custom))
      expect(outbox.add).not.toHaveBeenCalled()

      hook.current[1]({ eink: false })

      await vi.waitFor(() => expect(root.getAttribute('data-reader-eink')).toBe('off'))
      expect(inlineTokens()).toEqual(customTokens(custom))
    })

    it('starts with the tokens off the page when the e-ink display was left on', async () => {
      store({ ...DEFAULT_PREFS, theme: 'custom', custom, eink: true })
      const hook = mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(hook.current[0].eink).toBe(true))
      expect(root.getAttribute('data-reader-eink')).toBe('on')
      expect(inlineTokens()).toEqual({})
    })

    it('takes the tokens off the page, and out of storage, when the reader switches to another theme', async () => {
      store({ ...DEFAULT_PREFS, theme: 'custom', custom })
      const hook = mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(inlineTokens()).toEqual(customTokens(custom)))

      hook.current[1]({ theme: 'light' })

      await vi.waitFor(() => expect(root.getAttribute('data-reader-theme')).toBe('light'))
      expect(inlineTokens()).toEqual({})
      expect(localStorage.getItem(CUSTOM_TOKENS_KEY)).toBeNull()
      expect(hook.current[0].custom).toEqual(custom)
    })
  })

  describe('the reader’s own font', () => {
    const familyOnPage = () => root.style.getPropertyValue('--reader-font')

    it('says there is none, and counts as off, until one is added', async () => {
      store({ ...DEFAULT_PREFS, ownFont: true })
      const hook = mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(hook.current[0].ownFont).toBe(true))
      expect(hook.current[2]).toEqual(NO_OWN_FONT)
      expect(familyOnPage()).toBe(FONT_FAMILIES.literata)
    })

    /** The one test that keeps a font in the browser's real Cache Storage, as the app does. */
    it('draws the page once added, stays on this device, and goes with its file', async () => {
      const hook = mountHook(useReaderPrefs, undefined)
      await vi.waitFor(() => expect(hook.current[0]).toEqual(DEFAULT_PREFS))

      expect(await ownFont().save('regular', await fontFile('variable', 'Mine.woff2'))).toBe('ok')
      hook.current[1]({ ownFont: true, weight: 'light' })

      await vi.waitFor(() => expect(hook.current[0].ownFont).toBe(true))
      expect(hook.current[2].state).toBe('ready')
      expect(hook.current[2].font).toEqual({ name: 'Mine', variable: true, italic: null })
      expect(familyOnPage()).toBe(`"Folio Own", ${FONT_FAMILIES.literata}`)
      expect(root.style.getPropertyValue('--reader-weight')).toBe('300')
      expect(await caches.has(OWN_FONT_CACHE)).toBe(true)
      expect(outbox.add).not.toHaveBeenCalled()

      hook.unmount()
      const again = mountHook(useReaderPrefs, undefined)
      expect(again.current[2].state, 'still on the page').toBe('ready')
      expect(root.hasAttribute('data-own-font')).toBe(false)

      await ownFont().remove('regular')
      again.current[1]({ ownFont: false })
      await vi.waitFor(() => expect(again.current[0].ownFont).toBe(false))
      expect(again.current[2].state).toBe('none')
      expect(familyOnPage()).toBe(FONT_FAMILIES.literata)
      expect(await caches.has(OWN_FONT_CACHE)).toBe(false)
      expect(localStorage.getItem(OWN_FONT_KEY)).toBeNull()
    })

    it('hides the text while it loads, and only when it draws the page', async () => {
      localStorage.setItem(OWN_FONT_KEY, '{"name":"Gone","variable":false,"italic":null}')
      onTestFinished(() => ownFont().remove('regular'))
      const off = mountHook(useReaderPrefs, undefined)
      expect(root.hasAttribute('data-own-font')).toBe(false)
      off.unmount()

      store({ ...DEFAULT_PREFS, ownFont: true, font: 'geist', weight: 'light' })
      const hook = mountHook(useReaderPrefs, undefined)
      expect(root.getAttribute('data-own-font')).toBe('loading')
      await vi.waitFor(() => expect(hook.current[2].state).toBe('missing'))
      expect(root.hasAttribute('data-own-font')).toBe(false)
      expect(familyOnPage(), 'the font underneath shows').toBe(`"Folio Own", ${FONT_FAMILIES.geist}`)
      expect(root.style.getPropertyValue('--reader-weight'), 'its own weights stay').toBe('400')
    })
  })

  it('reads the settings again when a sync brings new ones, and only then', async () => {
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(hook.current[0]).toEqual(DEFAULT_PREFS))
    store(sepiaPrefs)

    bringInSync(['reading', 'listening'])
    expect(root.getAttribute('data-reader-theme')).toBe('light')

    bringInSync(['settings'])
    await vi.waitFor(() => expect(hook.current[0]).toEqual(sepiaPrefs))
    expect(root.getAttribute('data-reader-theme')).toBe('sepia')
  })

  it('stops listening for syncs when it unmounts', async () => {
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(synced.listeners.size).toBe(1))

    hook.unmount()
    expect(synced.listeners.size).toBe(0)
  })

  it('stops following the system’s contrast setting when it unmounts', async () => {
    const hook = mountHook(useReaderPrefs, undefined)
    await vi.waitFor(() => expect(root.getAttribute('data-reader-theme')).toBe('light'))
    hook.unmount()

    await useMoreContrast()
    expect(root.getAttribute('data-reader-theme')).toBe('light')
  })
})
