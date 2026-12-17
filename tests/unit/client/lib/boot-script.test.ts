import { describe, expect, it } from 'vitest'
import {
  CUSTOM_TOKENS_KEY,
  DEFAULT_PREFS,
  FONT_FAMILIES,
  MARGIN_OPTIONS,
  SPACING_OPTIONS,
  textVariables,
  WEIGHT_OPTIONS,
} from '~/client/features/reader/prefs'
import { BOOT_SCRIPT } from '~/client/lib/boot-script'
import { READER_FONTS, READER_THEMES } from '~/shared/sync/sync'

function run(options: {
  local?: Record<string, string>
  session?: Record<string, string>
  systemDark?: boolean
  moreContrast?: boolean
  slowScreen?: boolean
  search?: string
}) {
  /** Answers each media query the script asks as the options say, and no to any other. */
  const media: Record<string, boolean> = {
    '(prefers-color-scheme: dark)': options.systemDark ?? false,
    '(prefers-contrast: more)': options.moreContrast ?? false,
    '(update: slow)': options.slowScreen ?? false,
  }
  const attrs: Record<string, string> = {}
  const vars: Record<string, string> = {}
  const classes = new Set<string>()
  const el = {
    setAttribute: (k: string, v: string) => {
      attrs[k] = v
    },
    classList: {
      add: (c: string) => classes.add(c),
      toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
    },
    style: { setProperty: (k: string, v: string) => (vars[k] = v) },
  }
  const store = (data: Record<string, string> = {}) => ({
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v
    },
  })
  const local = store(options.local)
  const listeners: Record<string, (event: unknown) => void> = {}
  const win: { __folioInstallPrompt?: unknown } = {}
  new Function(
    'document',
    'localStorage',
    'sessionStorage',
    'matchMedia',
    'location',
    'addEventListener',
    'window',
    BOOT_SCRIPT,
  )(
    { documentElement: el },
    local,
    store(options.session),
    (query: string) => ({ matches: media[query] ?? false }),
    { search: options.search ?? '' },
    (type: string, listener: (event: unknown) => void) => {
      listeners[type] = listener
    },
    win,
  )
  return { attrs, vars, classes, local, listeners, win }
}

describe('BOOT_SCRIPT', () => {
  it('defaults to dark when nothing is saved, and the reader follows the site', () => {
    const { classes, attrs } = run({ systemDark: false })
    expect(classes.has('dark')).toBe(true)
    expect(attrs['data-reader-theme']).toBe('dark')
    expect(attrs['data-reader-ask']).toBe('closed')
  })

  it('keeps a saved light theme, and the reader follows it', () => {
    const { classes, attrs } = run({ local: { 'folio-theme': 'light' }, systemDark: true })
    expect(classes.has('dark')).toBe(false)
    expect(attrs['data-reader-theme']).toBe('light')
  })

  it('applies saved reader prefs as attributes and CSS variables', () => {
    const prefs = {
      theme: 'sepia',
      font: 'atkinson',
      fontSize: 23,
      leading: 'relaxed',
      measure: 'wide',
      layout: 'scroll',
      sidebarHidden: true,
      askOpen: true,
    }
    const { attrs, vars } = run({ local: { 'reader-prefs': JSON.stringify(prefs), 'folio-theme': 'light' } })
    expect(attrs['data-reader-theme']).toBe('sepia')
    expect(attrs['data-reader-sidebar']).toBe('hidden')
    expect(attrs['data-reader-ask']).toBe('open')
    expect(attrs['data-reader-layout']).toBe('scroll')
    expect(vars).toEqual({
      '--reader-font': FONT_FAMILIES.atkinson,
      '--reader-font-size': '23px',
      '--reader-leading': '2.15',
      '--reader-measure': '780px',
      '--reader-align': 'justify',
      '--reader-hyphens': 'auto',
      '--reader-weight': '400',
      '--reader-letter-spacing': '0em',
      '--reader-word-spacing': '0em',
      '--reader-margin': '1',
    })
  })

  describe('text weight, spacing and margins', () => {
    const varsFor = (prefs: Record<string, unknown>) => run({ local: { 'reader-prefs': JSON.stringify(prefs) } }).vars

    it('are set as the reader sets them, at every choice in every font', () => {
      for (const font of READER_FONTS)
        for (const { value: weight } of WEIGHT_OPTIONS) {
          const prefs = { ...DEFAULT_PREFS, font, weight }
          expect(varsFor(prefs), `${font} ${weight}`).toEqual(textVariables(prefs))
        }
      for (const { value } of SPACING_OPTIONS)
        for (const key of ['letterSpacing', 'wordSpacing'] as const) {
          const prefs = { ...DEFAULT_PREFS, [key]: value }
          expect(varsFor(prefs), `${key} ${value}`).toEqual(textVariables(prefs))
        }
      for (const { value: margins } of MARGIN_OPTIONS) {
        const prefs = { ...DEFAULT_PREFS, margins }
        expect(varsFor(prefs), margins).toEqual(textVariables(prefs))
      }
    })

    it('are at their defaults with nothing saved, and for a name the script doesn’t know', () => {
      const strange = { weight: 'toString', letterSpacing: 'constructor', wordSpacing: 7, margins: null }
      for (const vars of [run({}).vars, varsFor({}), varsFor(strange)]) {
        expect(vars).toEqual(textVariables(DEFAULT_PREFS))
        expect(vars['--reader-weight']).toBe('400')
        expect(vars['--reader-letter-spacing']).toBe('0em')
        expect(vars['--reader-word-spacing']).toBe('0em')
        expect(vars['--reader-margin']).toBe('1')
      }
    })
  })

  it('sets ragged, unhyphenated text when justify was saved as false, and justified text otherwise', () => {
    const ragged = run({ local: { 'reader-prefs': JSON.stringify({ justify: false }) } }).vars
    expect(ragged['--reader-align']).toBe('start')
    expect(ragged['--reader-hyphens']).toBe('manual')
    for (const justify of [true, 'false', null]) {
      const { vars } = run({ local: { 'reader-prefs': JSON.stringify({ justify }) } })
      expect(vars['--reader-align'], String(justify)).toBe('justify')
      expect(vars['--reader-hyphens'], String(justify)).toBe('auto')
    }
  })

  it('opens the reader in white on black when the system asks for more contrast and nothing is saved', () => {
    const { classes, attrs } = run({ moreContrast: true })
    expect(classes.has('dark')).toBe(true)
    expect(attrs['data-reader-theme']).toBe('contrast-dark')
  })

  it('opens the reader in black on white when the site is light and the system asks for more contrast', () => {
    const { attrs } = run({ local: { 'folio-theme': 'light' }, moreContrast: true })
    expect(attrs['data-reader-theme']).toBe('contrast-light')
  })

  it('keeps a saved reader theme when the system asks for more contrast', () => {
    const { attrs } = run({ local: { 'reader-prefs': JSON.stringify({ theme: 'sepia' }) }, moreContrast: true })
    expect(attrs['data-reader-theme']).toBe('sepia')
  })

  it('accepts each of the reader themes, and falls back to the default for an unknown one', () => {
    for (const theme of READER_THEMES) {
      const { attrs } = run({ local: { 'reader-prefs': JSON.stringify({ theme }) } })
      expect(attrs['data-reader-theme'], theme).toBe(theme)
    }
    for (const theme of ['neon', 'toString', 7, null]) {
      const { attrs } = run({ local: { 'reader-prefs': JSON.stringify({ theme }) } })
      expect(attrs['data-reader-theme'], String(theme)).toBe(DEFAULT_PREFS.theme)
    }
  })

  it('applies a saved size up to 44px, and falls back to the default past it', () => {
    expect(run({ local: { 'reader-prefs': '{"fontSize":44}' } }).vars['--reader-font-size']).toBe('44px')
    expect(run({ local: { 'reader-prefs': '{"fontSize":46}' } }).vars['--reader-font-size']).toBe(
      `${DEFAULT_PREFS.fontSize}px`,
    )
  })

  describe('a custom theme', () => {
    const custom = JSON.stringify({ theme: 'custom' })
    const tokens = { page: '242 242 242', paper: '255 255 255', ink: '0 0 0', 'hl-yellow': '250 204 21' }
    const tokenVars = (vars: Record<string, string>) =>
      Object.fromEntries(Object.entries(vars).filter(([name]) => name.startsWith('--r-')))

    it('copies the stored tokens onto the page before it is drawn', () => {
      const { attrs, vars } = run({ local: { 'reader-prefs': custom, [CUSTOM_TOKENS_KEY]: JSON.stringify(tokens) } })
      expect(attrs['data-reader-theme']).toBe('custom')
      expect(tokenVars(vars)).toEqual({
        '--r-page': '242 242 242',
        '--r-paper': '255 255 255',
        '--r-ink': '0 0 0',
        '--r-hl-yellow': '250 204 21',
      })
    })

    it('skips a name that isn’t a theme token and a value that isn’t an R G B triple', () => {
      const stored = {
        ink: '0 0 0',
        font: 'red',
        'reader-font-size': '99 99 99',
        paper: 'url(x)',
        page: '255 255 255;color:red',
        line: '1000 0 0',
        muted: 7,
        constructor: '1 2 3',
      }
      const { vars } = run({ local: { 'reader-prefs': custom, [CUSTOM_TOKENS_KEY]: JSON.stringify(stored) } })
      expect(tokenVars(vars)).toEqual({ '--r-ink': '0 0 0' })
    })

    it('leaves the tokens off for any other theme, and survives missing or corrupt ones', () => {
      const light = run({
        local: { 'reader-prefs': JSON.stringify({ theme: 'light' }), [CUSTOM_TOKENS_KEY]: JSON.stringify(tokens) },
      })
      expect(tokenVars(light.vars)).toEqual({})
      for (const stored of [undefined, '{oops', '[1,2]', 'null', '"ink"']) {
        const local: Record<string, string> = { 'reader-prefs': custom }
        if (stored !== undefined) local[CUSTOM_TOKENS_KEY] = stored
        const { attrs, vars } = run({ local })
        expect(attrs['data-reader-theme'], String(stored)).toBe('custom')
        expect(tokenVars(vars), String(stored)).toEqual({})
      }
    })
  })

  describe('the e-ink display', () => {
    it('is off unless it was saved as on', () => {
      expect(run({}).attrs['data-reader-eink']).toBe('off')
      expect(run({ local: { 'reader-prefs': '{"eink":true}' } }).attrs['data-reader-eink']).toBe('on')
      for (const eink of [false, 'true', 1, null])
        expect(
          run({ local: { 'reader-prefs': JSON.stringify({ eink }) } }).attrs['data-reader-eink'],
          String(eink),
        ).toBe('off')
    })

    it('follows a screen that says it updates slowly when nothing is saved, as parsePrefs does', () => {
      expect(run({ slowScreen: true }).attrs['data-reader-eink']).toBe('on')
      expect(run({ slowScreen: true, local: { 'reader-prefs': '{"theme":"sepia"}' } }).attrs['data-reader-eink']).toBe(
        'on',
      )
      expect(run({ slowScreen: true, local: { 'reader-prefs': '{"eink":false}' } }).attrs['data-reader-eink']).toBe(
        'off',
      )
      expect(run({ slowScreen: true, local: { 'reader-prefs': '{oops' } }).attrs['data-reader-eink']).toBe('on')
    })

    it('leaves a custom theme’s stored tokens off the page, so it is first drawn black on white', () => {
      const tokens = JSON.stringify({ paper: '255 255 255', ink: '0 0 0' })
      const { attrs, vars } = run({
        local: { 'reader-prefs': JSON.stringify({ theme: 'custom', eink: true }), [CUSTOM_TOKENS_KEY]: tokens },
      })
      expect(attrs['data-reader-theme']).toBe('custom')
      expect(Object.keys(vars).filter((name) => name.startsWith('--r-'))).toEqual([])
    })
  })

  it('survives corrupt storage, with the reader following the dark default', () => {
    const { attrs, vars } = run({ local: { 'reader-prefs': '{oops' } })
    expect(attrs['data-reader-theme']).toBe('dark')
    expect(vars['--reader-font']).toBe(FONT_FAMILIES.literata)
    expect(attrs['data-reader-layout']).toBe('pages')
  })

  it('is in page mode unless scroll was saved', () => {
    expect(run({}).attrs['data-reader-layout']).toBe('pages')
    expect(run({ local: { 'reader-prefs': '{"layout":"sideways"}' } }).attrs['data-reader-layout']).toBe('pages')
  })

  it('falls back to Literata for an unknown or inherited font name, as parsePrefs does', () => {
    for (const font of ['comic-sans', 'toString', 7, null]) {
      const { vars } = run({ local: { 'reader-prefs': JSON.stringify({ font }) } })
      expect(vars['--reader-font'], String(font)).toBe(FONT_FAMILIES.literata)
    }
    expect(run({}).vars['--reader-font']).toBe(FONT_FAMILIES.literata)
  })

  it('turns on embedded mode from ?iframe=true and remembers hideTopBar', () => {
    const { attrs, local } = run({ search: '?iframe=true&hideTopBar=true' })
    expect(attrs['data-embed']).toBe('on')
    expect(attrs['data-hide-top-bar']).toBe('on')
    expect(local.getItem('hideTopBar')).toBe('true')
  })

  it('catches beforeinstallprompt before hydration: no browser banner, and the event kept for the Install app row', () => {
    const { listeners, win } = run({})
    let prevented = false
    const event = { preventDefault: () => (prevented = true) }
    listeners.beforeinstallprompt?.(event)
    expect(prevented).toBe(true)
    expect(win.__folioInstallPrompt).toBe(event)
  })
})
