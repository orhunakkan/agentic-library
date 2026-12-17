import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  changesSynced,
  DEFAULT_PREFS,
  defaultTheme,
  FONT_FAMILIES,
  FONT_OPTIONS,
  FONT_SIZES,
  LAYOUT_NAMES,
  LAYOUT_OPTIONS,
  LEADING_NAMES,
  LEADING_OPTIONS,
  LETTER_SPACING_VALUES,
  MARGIN_NAMES,
  MARGIN_OPTIONS,
  MARGIN_VALUES,
  MEASURE_NAMES,
  MEASURE_OPTIONS,
  MEASURE_VALUES,
  MORE_CONTRAST_QUERY,
  PROGRESS_NAMES,
  PROGRESS_OPTIONS,
  parsePrefs,
  pickSynced,
  type ReaderPrefs,
  type SiteLook,
  SLOW_SCREEN_QUERY,
  SPACING_NAMES,
  SPACING_OPTIONS,
  siteLook,
  stepFontSize,
  THEME_NAMES,
  THEME_OPTIONS,
  textVariables,
  textWeight,
  WEIGHT_NAMES,
  WEIGHT_OPTIONS,
  WORD_SPACING_VALUES,
  weightChoices,
  withSynced,
} from '~/client/features/reader/prefs'
import { LEADINGS, MEASURES, READER_FONTS, READER_THEMES } from '~/shared/sync/sync'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const LIGHT: SiteLook = { dark: false, moreContrast: false, slowScreen: false }
const DARK: SiteLook = { dark: true, moreContrast: false, slowScreen: false }

describe('defaultTheme', () => {
  it('follows the site’s light or dark, in high contrast when the system asks for more contrast', () => {
    expect(defaultTheme({ dark: false, moreContrast: false })).toBe('light')
    expect(defaultTheme({ dark: true, moreContrast: false })).toBe('dark')
    expect(defaultTheme({ dark: false, moreContrast: true })).toBe('contrast-light')
    expect(defaultTheme({ dark: true, moreContrast: true })).toBe('contrast-dark')
  })
})

describe('siteLook', () => {
  /** Puts a page in place whose root has the given classes, on a system that answers the given media queries. */
  function showPage(classes: string[], matching: string[]) {
    vi.stubGlobal('document', {
      documentElement: { classList: { contains: (name: string) => classes.includes(name) } },
    })
    vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: matching.includes(query) }) })
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads the site’s dark class and the system’s request for more contrast', () => {
    showPage([], [])
    expect(siteLook()).toEqual({ dark: false, moreContrast: false, slowScreen: false })
    showPage(['dark'], [MORE_CONTRAST_QUERY])
    expect(siteLook()).toEqual({ dark: true, moreContrast: true, slowScreen: false })
  })

  it('reads whether the screen updates slowly, as an e-ink panel says it does', () => {
    expect(SLOW_SCREEN_QUERY).toBe('(update: slow)')
    showPage([], [SLOW_SCREEN_QUERY])
    expect(siteLook()).toEqual({ dark: false, moreContrast: false, slowScreen: true })
  })

  it('answers only the contrast and update queries, not another one that matches', () => {
    showPage([], ['(prefers-contrast: less)', '(prefers-color-scheme: dark)', '(update: fast)'])
    expect(siteLook()).toEqual({ dark: false, moreContrast: false, slowScreen: false })
  })
})

describe('parsePrefs', () => {
  it('uses defaults on first visit', () => {
    expect(parsePrefs(null, LIGHT)).toEqual(DEFAULT_PREFS)
  })

  it('starts in dark when the site is dark and nothing is saved', () => {
    expect(parsePrefs(null, DARK).theme).toBe('dark')
  })

  it('starts in a high-contrast theme when the system asks for more contrast and nothing is saved', () => {
    expect(parsePrefs(null, { ...DARK, moreContrast: true })).toEqual({ ...DEFAULT_PREFS, theme: 'contrast-dark' })
    expect(parsePrefs(null, { ...LIGHT, moreContrast: true }).theme).toBe('contrast-light')
  })

  it('keeps a saved theme regardless of the site theme and the contrast setting', () => {
    expect(parsePrefs(JSON.stringify({ ...DEFAULT_PREFS, theme: 'sepia' }), DARK).theme).toBe('sepia')
    expect(
      parsePrefs(JSON.stringify({ ...DEFAULT_PREFS, theme: 'light' }), { ...DARK, moreContrast: true }).theme,
    ).toBe('light')
    expect(parsePrefs(JSON.stringify({ ...DEFAULT_PREFS, theme: 'contrast-dark' }), LIGHT).theme).toBe('contrast-dark')
  })

  it('replaces invalid fields with defaults and ignores garbage', () => {
    expect(parsePrefs('{"theme":"neon","fontSize":18,"leading":"relaxed"}', LIGHT)).toEqual({
      ...DEFAULT_PREFS,
      leading: 'relaxed',
    })
    expect(parsePrefs('not json', LIGHT)).toEqual(DEFAULT_PREFS)
  })

  it('sets vertical books vertically unless saved as false', () => {
    expect(DEFAULT_PREFS.vertical).toBe(true)
    expect(parsePrefs('{"vertical":false}', LIGHT).vertical).toBe(false)
    for (const saved of ['{}', '{"vertical":"false"}', '{"vertical":null}'])
      expect(parsePrefs(saved, LIGHT).vertical, saved).toBe(true)
  })

  it('remembers whether the Ask panel was open, closed unless saved as true', () => {
    expect(DEFAULT_PREFS.askOpen).toBe(false)
    expect(parsePrefs('{"askOpen":true}', LIGHT).askOpen).toBe(true)
    expect(parsePrefs('{"askOpen":"yes"}', LIGHT).askOpen).toBe(false)
  })
})

describe('font', () => {
  it('is Literata unless another of the five was saved', () => {
    expect(DEFAULT_PREFS.font).toBe('literata')
    expect(parsePrefs('{"font":"opendyslexic"}', LIGHT).font).toBe('opendyslexic')
    expect(parsePrefs('{"font":"comic-sans"}', LIGHT).font).toBe('literata')
    expect(parsePrefs('{"font":3}', LIGHT).font).toBe('literata')
    expect(parsePrefs('{"font":"toString"}', LIGHT).font).toBe('literata')
  })

  it('offers the five fonts in order, each with a CSS stack', () => {
    expect(FONT_OPTIONS.map((f) => f.label)).toEqual([
      'Literata',
      'Source Serif',
      'Geist',
      'Atkinson Hyperlegible',
      'OpenDyslexic',
    ])
    for (const f of FONT_OPTIONS) expect(FONT_FAMILIES[f.value], f.value).toMatch(/^"[^"]+", /)
    expect(Object.keys(FONT_FAMILIES).sort()).toEqual(FONT_OPTIONS.map((f) => f.value).sort())
  })

  it('names each family as its package’s CSS does', () => {
    const files: Record<string, string> = {
      literata: '@fontsource-variable/literata/opsz.css',
      'source-serif': '@fontsource-variable/source-serif-4/opsz.css',
      geist: '@fontsource-variable/geist/wght.css',
      atkinson: '@fontsource-variable/atkinson-hyperlegible-next/wght.css',
      opendyslexic: '@fontsource/opendyslexic/400.css',
    }
    for (const f of FONT_OPTIONS) {
      const css = readFileSync(`node_modules/${files[f.value]}`, 'utf8')
      const family = /font-family: '([^']+)'/.exec(css)?.[1]
      expect(FONT_FAMILIES[f.value].startsWith(`"${family}"`), f.value).toBe(true)
    }
  })
})

describe('layout', () => {
  it('is pages unless scroll was saved', () => {
    expect(DEFAULT_PREFS.layout).toBe('pages')
    expect(parsePrefs('{"layout":"scroll"}', LIGHT).layout).toBe('scroll')
    expect(parsePrefs('{"layout":"columns"}', LIGHT).layout).toBe('pages')
    expect(parsePrefs('{"layout":true}', LIGHT).layout).toBe('pages')
  })

  it('offers Pages and Scroll', () => {
    expect(LAYOUT_OPTIONS).toEqual([
      { value: 'pages', label: 'Pages' },
      { value: 'scroll', label: 'Scroll' },
    ])
  })
})

describe('justify', () => {
  it('justifies text unless it was saved as false', () => {
    expect(DEFAULT_PREFS.justify).toBe(true)
    expect(parsePrefs('{"justify":false}', LIGHT).justify).toBe(false)
    expect(parsePrefs('{"justify":true}', LIGHT).justify).toBe(true)
    for (const justify of ['false', 0, null]) expect(parsePrefs(JSON.stringify({ justify }), LIGHT).justify).toBe(true)
  })

  it('stays on this device', () => {
    expect(changesSynced({ justify: false }, DEFAULT_PREFS)).toBe(false)
    expect(pickSynced({ ...DEFAULT_PREFS, justify: false })).toEqual(pickSynced(DEFAULT_PREFS))
  })
})

describe('text weight, spacing and margins', () => {
  const CHOICES = {
    weight: { values: ['light', 'regular', 'medium', 'bold'], fallback: 'regular' },
    letterSpacing: { values: ['normal', 'wide', 'wider'], fallback: 'normal' },
    wordSpacing: { values: ['normal', 'wide', 'wider'], fallback: 'normal' },
    margins: { values: ['narrow', 'normal', 'wide'], fallback: 'normal' },
  } as const
  const keys = ['weight', 'letterSpacing', 'wordSpacing', 'margins'] as const

  it.each(keys)('reads a saved %s back, and falls back to the default for anything else', (key) => {
    const { values, fallback } = CHOICES[key]
    expect(DEFAULT_PREFS[key]).toBe(fallback)
    expect(parsePrefs(null, LIGHT)[key]).toBe(fallback)
    for (const value of values) expect(parsePrefs(JSON.stringify({ [key]: value }), LIGHT)[key]).toBe(value)
    for (const value of ['heavy', 'toString', 400, true, null])
      expect(parsePrefs(JSON.stringify({ [key]: value }), LIGHT)[key], String(value)).toBe(fallback)
  })

  it.each(keys)('keeps %s on this device', (key) => {
    for (const value of CHOICES[key].values) {
      expect(changesSynced({ [key]: value }, DEFAULT_PREFS)).toBe(false)
      expect(pickSynced({ ...DEFAULT_PREFS, [key]: value })).toEqual(pickSynced(DEFAULT_PREFS))
    }
    const last = CHOICES[key].values.at(-1)
    expect(withSynced({ ...DEFAULT_PREFS, [key]: last }, pickSynced(DEFAULT_PREFS))[key]).toBe(last)
  })

  it('spaces letters and words by up to what WCAG 1.4.12 names, and scales the margins from half to 1.75', () => {
    expect(LETTER_SPACING_VALUES).toEqual({ normal: '0em', wide: '0.06em', wider: '0.12em' })
    expect(WORD_SPACING_VALUES).toEqual({ normal: '0em', wide: '0.08em', wider: '0.16em' })
    expect(MARGIN_VALUES).toEqual({ narrow: 0.5, normal: 1, wide: 1.75 })
  })

  it('offers every weight for a font that has them all, and regular and bold for OpenDyslexic', () => {
    for (const font of READER_FONTS.filter((name) => name !== 'opendyslexic'))
      expect(weightChoices(font), font).toEqual(['light', 'regular', 'medium', 'bold'])
    expect(weightChoices('opendyslexic')).toEqual(['regular', 'bold'])
  })

  it('draws the saved weight where the font has it, and light and medium as regular where it doesn’t', () => {
    expect(CHOICES.weight.values.map((weight) => textWeight('literata', weight))).toEqual([300, 400, 500, 600])
    expect(CHOICES.weight.values.map((weight) => textWeight('opendyslexic', weight))).toEqual([400, 400, 400, 600])
  })
})

describe('the reader’s own font', () => {
  const STATIC = { variable: false }
  const VARIABLE = { variable: true }

  it('is off unless it was saved as true, and stays on this device', () => {
    expect(DEFAULT_PREFS.ownFont).toBe(false)
    expect(parsePrefs('{"ownFont":true}', LIGHT).ownFont).toBe(true)
    for (const ownFont of [false, 'true', 1, null])
      expect(parsePrefs(JSON.stringify({ ownFont }), LIGHT).ownFont, String(ownFont)).toBe(false)
    expect(changesSynced({ ownFont: true }, DEFAULT_PREFS)).toBe(false)
    expect(pickSynced({ ...DEFAULT_PREFS, ownFont: true })).toEqual(pickSynced(DEFAULT_PREFS))
  })

  it('stays on when another font arrives by sync, which changes only what is underneath', () => {
    const synced = withSynced({ ...DEFAULT_PREFS, ownFont: true }, { ...pickSynced(DEFAULT_PREFS), font: 'geist' })
    expect(synced).toMatchObject({ ownFont: true, font: 'geist' })
  })

  it('draws the text, with the chosen font for the letters it lacks', () => {
    const prefs: ReaderPrefs = { ...DEFAULT_PREFS, ownFont: true, font: 'geist' }
    expect(textVariables(prefs, STATIC)['--reader-font']).toBe(`"Folio Own", ${FONT_FAMILIES.geist}`)
  })

  it('counts as off when no font is remembered, or another is chosen', () => {
    const prefs: ReaderPrefs = { ...DEFAULT_PREFS, ownFont: true, font: 'opendyslexic', weight: 'medium' }
    expect(textVariables(prefs, null)).toEqual(textVariables({ ...prefs, ownFont: false }, null))
    expect(textVariables({ ...prefs, ownFont: false }, VARIABLE)).toEqual(textVariables(prefs, null))
  })

  it('has every weight when it is variable, and regular and bold when it isn’t, whatever font is underneath', () => {
    for (const font of READER_FONTS) {
      expect(weightChoices(font, VARIABLE), font).toEqual(['light', 'regular', 'medium', 'bold'])
      expect(weightChoices(font, STATIC), font).toEqual(['regular', 'bold'])
    }
    expect(textWeight('opendyslexic', 'light', VARIABLE)).toBe(300)
    expect(textWeight('literata', 'light', STATIC)).toBe(400)
    const light: ReaderPrefs = { ...DEFAULT_PREFS, ownFont: true, weight: 'light' }
    expect(textVariables(light, STATIC)['--reader-weight']).toBe('400')
    expect(textVariables(light, VARIABLE)['--reader-weight']).toBe('300')
  })
})

describe('spread', () => {
  it('is off unless it was saved as true', () => {
    expect(DEFAULT_PREFS.spread).toBe(false)
    expect(parsePrefs(null, LIGHT).spread).toBe(false)
    expect(parsePrefs('{"spread":true}', LIGHT).spread).toBe(true)
    for (const spread of [false, 'true', 1, null])
      expect(parsePrefs(JSON.stringify({ spread }), LIGHT).spread).toBe(false)
  })

  it('stays on this device', () => {
    expect(changesSynced({ spread: true }, DEFAULT_PREFS)).toBe(false)
    expect(pickSynced({ ...DEFAULT_PREFS, spread: true })).toEqual(pickSynced(DEFAULT_PREFS))
  })
})

describe('ruler', () => {
  it('is off unless it was saved as true', () => {
    expect(DEFAULT_PREFS.ruler).toBe(false)
    expect(parsePrefs(null, LIGHT).ruler).toBe(false)
    expect(parsePrefs('{"ruler":true}', LIGHT).ruler).toBe(true)
    for (const ruler of [false, 'true', 1, null]) expect(parsePrefs(JSON.stringify({ ruler }), LIGHT).ruler).toBe(false)
  })

  it('stays on this device', () => {
    expect(changesSynced({ ruler: true }, DEFAULT_PREFS)).toBe(false)
    expect(pickSynced({ ...DEFAULT_PREFS, ruler: true })).toEqual(pickSynced(DEFAULT_PREFS))
  })
})

describe('eink', () => {
  const SLOW: SiteLook = { ...LIGHT, slowScreen: true }

  it('is off by default', () => {
    expect(DEFAULT_PREFS.eink).toBe(false)
    expect(parsePrefs(null, LIGHT).eink).toBe(false)
    expect(parsePrefs('{"theme":"sepia"}', DARK).eink).toBe(false)
  })

  it('is on when nothing is saved and the screen says it updates slowly', () => {
    expect(parsePrefs(null, SLOW)).toEqual({ ...DEFAULT_PREFS, eink: true })
    expect(parsePrefs('{"theme":"sepia"}', SLOW).eink).toBe(true)
    expect(parsePrefs('{"eink":"yes"}', SLOW).eink).toBe(true)
  })

  it('keeps a saved choice, whatever the screen says', () => {
    expect(parsePrefs('{"eink":false}', SLOW).eink).toBe(false)
    expect(parsePrefs('{"eink":true}', LIGHT).eink).toBe(true)
  })

  it('leaves the default theme alone', () => {
    expect(parsePrefs(null, SLOW).theme).toBe('light')
    expect(parsePrefs(null, { ...DARK, slowScreen: true }).theme).toBe('dark')
  })

  it('stays on this device', () => {
    expect(changesSynced({ eink: true }, DEFAULT_PREFS)).toBe(false)
    expect(pickSynced({ ...DEFAULT_PREFS, eink: true })).toEqual(pickSynced(DEFAULT_PREFS))
  })
})

describe('stepFontSize', () => {
  it('moves in 2px steps from 15 to 27, then in larger ones up to 44', () => {
    expect(FONT_SIZES).toEqual([15, 17, 19, 21, 23, 25, 27, 30, 34, 38, 44])
    expect(stepFontSize(19, 1)).toBe(21)
    expect(stepFontSize(19, -1)).toBe(17)
    expect(stepFontSize(27, 1)).toBe(30)
    expect(stepFontSize(38, 1)).toBe(44)
    expect(stepFontSize(30, -1)).toBe(27)
  })

  it('stops at the bounds', () => {
    expect(stepFontSize(44, 1)).toBe(44)
    expect(stepFontSize(15, -1)).toBe(15)
  })

  it('keeps a saved size from the larger steps', () => {
    expect(parsePrefs('{"fontSize":44}', LIGHT).fontSize).toBe(44)
    expect(parsePrefs('{"fontSize":34}', LIGHT).fontSize).toBe(34)
    expect(parsePrefs('{"fontSize":45}', LIGHT).fontSize).toBe(DEFAULT_PREFS.fontSize)
  })
})

describe('THEME_OPTIONS', () => {
  const css = readFileSync('src/client/styles/app.css', 'utf8')
  const channels = (theme: string, token: string) => {
    const at = css.indexOf(`:root[data-reader-theme="${theme}"] {`)
    const block = css.slice(at, css.indexOf('}', at))
    const m = new RegExp(`--${token}: (\\d+) (\\d+) (\\d+);`).exec(block)
    return m ? `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : null
  }
  const hex = (swatch: string, prefix: string) =>
    swatch.includes(`${prefix}-white`)
      ? '#ffffff'
      : (new RegExp(`${prefix}-\\[(#[0-9a-f]{6})\\]`).exec(swatch)?.[1] ?? null)

  it('paints each tile in its theme’s paper and ink, but the custom one, which the reader’s colours paint', () => {
    expect(THEME_OPTIONS.map((t) => t.value)).toEqual([...READER_THEMES])
    for (const t of THEME_OPTIONS.filter((option) => option.value !== 'custom')) {
      expect(hex(t.swatch, 'bg'), t.value).toBe(channels(t.value, 'r-paper'))
      expect(hex(t.swatch, 'text'), t.value).toBe(channels(t.value, 'r-ink'))
    }
  })
})

describe('the high-contrast themes', () => {
  it('are named for their colours, black on white and white on black', () => {
    const labels = Object.fromEntries(THEME_OPTIONS.map((t) => [t.value, t.label]))
    expect(labels['contrast-light']).toBe('Black on white')
    expect(labels['contrast-dark']).toBe('White on black')
  })
})

describe('synced settings', () => {
  const device: ReaderPrefs = {
    ...DEFAULT_PREFS,
    fontSize: 23,
    layout: 'scroll',
    sidebarHidden: true,
    askOpen: true,
  }

  it('picks theme, font, line spacing and page width', () => {
    expect(pickSynced({ ...device, theme: 'sepia', font: 'geist', leading: 'compact', measure: 'wide' })).toEqual({
      theme: 'sepia',
      font: 'geist',
      leading: 'compact',
      measure: 'wide',
    })
  })

  it('takes the account’s four and keeps the device’s font size, layout and panel', () => {
    const next = withSynced(device, { theme: 'dark', font: 'atkinson', leading: 'relaxed', measure: 'narrow' })
    expect(next).toEqual({
      ...device,
      theme: 'dark',
      font: 'atkinson',
      leading: 'relaxed',
      measure: 'narrow',
    })
  })

  it('tells a change to a synced setting from one to the device’s own', () => {
    expect(changesSynced({ theme: 'dark' }, device)).toBe(true)
    expect(changesSynced({ theme: device.theme }, device)).toBe(false)
    expect(changesSynced({ fontSize: 15, layout: 'pages' }, device)).toBe(false)
  })

  it('offers exactly the shared lists’ values', () => {
    const sorted = (values: readonly string[]) => [...values].sort()
    expect(sorted(FONT_OPTIONS.map((o) => o.value))).toEqual(sorted(READER_FONTS))
    expect(sorted(THEME_OPTIONS.map((o) => o.value))).toEqual(sorted(READER_THEMES))
    expect(sorted(LEADING_OPTIONS.map((o) => o.value))).toEqual(sorted(LEADINGS))
    expect(sorted(Object.keys(MEASURE_VALUES))).toEqual(sorted(MEASURES))
  })
})

describe('custom colours', () => {
  const custom = { paper: '#fdf6e3', ink: '#073642' }
  const device: ReaderPrefs = { ...DEFAULT_PREFS, fontSize: 23, justify: false }

  it('are none until the reader chooses some, and are read back when readable', () => {
    expect(DEFAULT_PREFS.custom).toBeNull()
    expect(parsePrefs(JSON.stringify({ theme: 'custom', custom }), LIGHT)).toMatchObject({ theme: 'custom', custom })
  })

  it('are dropped when malformed or too close to read', () => {
    for (const bad of [{ paper: '#ffffff', ink: '#eeeeee' }, { paper: 'white', ink: 'black' }, 'navy', 3])
      expect(parsePrefs(JSON.stringify({ theme: 'custom', custom: bad }), LIGHT).custom, JSON.stringify(bad)).toBeNull()
  })

  it('are synced with the theme when set, and left out when not', () => {
    expect(pickSynced({ ...device, theme: 'custom', custom })).toEqual({
      ...pickSynced(device),
      theme: 'custom',
      custom,
    })
    expect(pickSynced(device)).not.toHaveProperty('custom')
  })

  it('are taken from the account when it has some, and kept from the device when it has none', () => {
    const theirs = { paper: '#000000', ink: '#ffff00' }
    const values = { theme: 'custom', font: 'literata', leading: 'normal', measure: 'normal' } as const
    expect(withSynced({ ...device, custom }, { ...values, custom: theirs })).toEqual({
      ...device,
      theme: 'custom',
      custom: theirs,
    })
    expect(withSynced({ ...device, custom }, values)).toEqual({ ...device, theme: 'custom', custom })
  })

  it('change the synced settings only when the paper or the ink differs', () => {
    const current = { ...device, theme: 'custom' as const, custom }
    expect(changesSynced({ custom: { ...custom } }, current)).toBe(false)
    expect(changesSynced({ custom: { ...custom, ink: '#000000' } }, current)).toBe(true)
    expect(changesSynced({ custom: { ...custom, paper: '#ffffff' } }, current)).toBe(true)
    expect(changesSynced({ custom }, device)).toBe(true)
    expect(changesSynced({ custom: null }, device)).toBe(false)
  })
})

describe('progress', () => {
  it('shows the page by default, and keeps a saved page, percent or time left', () => {
    expect(DEFAULT_PREFS.progress).toBe('page')
    for (const progress of ['page', 'percent', 'time'] as const) {
      expect(parsePrefs(JSON.stringify({ progress }), LIGHT).progress).toBe(progress)
    }
  })

  it('falls back to the page for any other value', () => {
    for (const progress of ['minutes', 3, null, 'toString']) {
      expect(parsePrefs(JSON.stringify({ progress }), LIGHT).progress).toBe('page')
    }
  })

  it('stays on this device', () => {
    expect(changesSynced({ progress: 'time' }, DEFAULT_PREFS)).toBe(false)
    expect(pickSynced({ ...DEFAULT_PREFS, progress: 'time' })).toEqual(pickSynced(DEFAULT_PREFS))
  })

  it('offers page, percent and time left, in that order', () => {
    expect(PROGRESS_OPTIONS).toEqual([
      { value: 'page', label: 'Page' },
      { value: 'percent', label: 'Percent' },
      { value: 'time', label: 'Time left' },
    ])
  })
})

describe('the settings’ names for each choice', () => {
  const english = testI18n('en')
  const pseudo = testI18n('en-XA')
  const lists = [
    [THEME_OPTIONS, THEME_NAMES],
    [LEADING_OPTIONS, LEADING_NAMES],
    [MEASURE_OPTIONS, MEASURE_NAMES],
    [LAYOUT_OPTIONS, LAYOUT_NAMES],
    [PROGRESS_OPTIONS, PROGRESS_NAMES],
    [WEIGHT_OPTIONS, WEIGHT_NAMES],
    [SPACING_OPTIONS, SPACING_NAMES],
    [MARGIN_OPTIONS, MARGIN_NAMES],
  ] as const

  it('names each choice in English as its option’s label does', () => {
    for (const [options, names] of lists)
      for (const option of options) expect(english._(names[option.value as keyof typeof names])).toBe(option.label)
  })

  it('translates each name', () => {
    for (const [options, names] of lists)
      for (const option of options)
        expect(untranslatedWords([pseudo._(names[option.value as keyof typeof names])])).toEqual([])
  })
})
