import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { isOneOf } from '~/shared/lib/json-shape'
import {
  type CustomColors,
  LEADINGS,
  MEASURES,
  parseCustomColors,
  READER_FONTS,
  READER_THEMES,
  type SyncedSettings,
  sameCustomColors,
} from '~/shared/sync/sync'
import type { OwnFont } from './own-font'
import { OWN_FONT_FAMILY } from './own-font-constants'

export type ReaderTheme = (typeof READER_THEMES)[number]
export type Leading = (typeof LEADINGS)[number]
export type Measure = (typeof MEASURES)[number]
export type ReaderFont = (typeof READER_FONTS)[number]
export const TEXT_WEIGHTS = ['light', 'regular', 'medium', 'bold'] as const
export const SPACINGS = ['normal', 'wide', 'wider'] as const
export const MARGINS = ['narrow', 'normal', 'wide'] as const
export type TextWeight = (typeof TEXT_WEIGHTS)[number]
export type Spacing = (typeof SPACINGS)[number]
export type Margins = (typeof MARGINS)[number]
export type ReaderLayout = 'pages' | 'scroll'
/** What the reader's progress line shows: the page in the chapter, the percentage of the book, or the time left. */
export type ProgressMode = 'page' | 'percent' | 'time'

export interface ReaderPrefs {
  theme: ReaderTheme
  font: ReaderFont
  /**
   * Whether the text is drawn in the reader's own font (own-font.ts), with `font` for the letters it lacks and for when
   * its file is gone. On this device only, as another hasn't got the file. With no font remembered it counts as off.
   */
  ownFont: boolean
  fontSize: number
  leading: Leading
  measure: Measure
  layout: ReaderLayout
  progress: ProgressMode
  sidebarHidden: boolean
  askOpen: boolean
  /** Whether paragraphs are justified and hyphenated, or ragged from where their lines start. On this device only. */
  justify: boolean
  /** The custom theme's colours, once chosen; synced with the theme. */
  custom: CustomColors | null
  /**
   * Whether the reader is drawn for an e-ink screen: black on white, without motion, with larger buttons. A property of
   * the screen, so it stays on this device.
   */
  eink: boolean
  /**
   * Whether the pages layout shows two columns side by side when the reading area has room for them. A window's width
   * belongs to the device, so it stays on this device.
   */
  spread: boolean
  /**
   * Whether a vertical book is set in vertical lines here, or in horizontal ones. Whether the screen suits them is the
   * device's, so it stays on this device.
   */
  vertical: boolean
  /**
   * Whether the reading ruler shows: a clear band a line and a half tall, with the page above and below it dimmed. A
   * help for keeping one's place on this device, so it stays here.
   */
  ruler: boolean
  /**
   * How heavy the text is, how far apart its letters and words stand, and how wide the page's side margins are. They
   * suit a screen, as the type size does, so they stay on this device.
   */
  weight: TextWeight
  letterSpacing: Spacing
  wordSpacing: Spacing
  margins: Margins
}

export const PREFS_KEY = 'reader-prefs'
export const PREFS_AT_KEY = 'reader-prefs-at'
/** The custom theme's tokens as `applyPrefs` last set them, which the boot script copies onto the page. */
export const CUSTOM_TOKENS_KEY = 'reader-custom-tokens'
const SYNCED_KEYS = ['theme', 'font', 'leading', 'measure'] as const
export const FONT_SIZES = [15, 17, 19, 21, 23, 25, 27, 30, 34, 38, 44] as const
export const LEADING_VALUES: Record<Leading, number> = { compact: 1.6, normal: 1.85, relaxed: 2.15 }
export const MEASURE_VALUES: Record<Measure, number> = { narrow: 560, normal: 660, wide: 780 }
export const WEIGHT_VALUES: Record<TextWeight, number> = { light: 300, regular: 400, medium: 500, bold: 600 }
/** The widest spacings are those WCAG 1.4.12 names as what a reader may need. */
export const LETTER_SPACING_VALUES: Record<Spacing, string> = { normal: '0em', wide: '0.06em', wider: '0.12em' }
export const WORD_SPACING_VALUES: Record<Spacing, string> = { normal: '0em', wide: '0.08em', wider: '0.16em' }
/** What the article's side padding is multiplied by. */
export const MARGIN_VALUES: Record<Margins, number> = { narrow: 0.5, normal: 1, wide: 1.75 }
export const FONT_FAMILIES: Record<ReaderFont, string> = {
  literata: '"Literata Variable", ui-serif, Georgia, serif',
  'source-serif': '"Source Serif 4 Variable", ui-serif, Georgia, serif',
  geist: '"Geist Variable", ui-sans-serif, system-ui, sans-serif',
  atkinson: '"Atkinson Hyperlegible Next Variable", ui-sans-serif, system-ui, sans-serif',
  opendyslexic: '"OpenDyslexic", ui-sans-serif, system-ui, sans-serif',
}
/** Whether each font has serifs, as `data-reader-face`, for the system fonts vertical text is drawn in (app.css). */
export const FONT_FACES: Record<ReaderFont, 'serif' | 'sans'> = {
  literata: 'serif',
  'source-serif': 'serif',
  geist: 'sans',
  atkinson: 'sans',
  opendyslexic: 'sans',
}
export const FONT_OPTIONS: { value: ReaderFont; label: string }[] = [
  { value: 'literata', label: 'Literata' },
  { value: 'source-serif', label: 'Source Serif' },
  { value: 'geist', label: 'Geist' },
  { value: 'atkinson', label: 'Atkinson Hyperlegible' },
  { value: 'opendyslexic', label: 'OpenDyslexic' },
]

export const THEME_OPTIONS: { value: ReaderTheme; label: string; swatch: string }[] = [
  { value: 'light', label: 'Light', swatch: 'bg-white text-[#2a3450] border-[#d9dceb]' },
  { value: 'sepia', label: 'Sepia', swatch: 'bg-[#fbf5e9] text-[#443728] border-[#e2d4bc]' },
  { value: 'dark', label: 'Dark', swatch: 'bg-[#171b33] text-[#c9cce3] border-[#2a3056]' },
  { value: 'contrast-light', label: 'Black on white', swatch: 'bg-[#ffffff] text-[#000000] border-[#000000]' },
  { value: 'contrast-dark', label: 'White on black', swatch: 'bg-[#000000] text-[#ffffff] border-[#ffffff]' },
  /** Painted by the reader's own colours, which the settings set inline. */
  { value: 'custom', label: 'Custom', swatch: '' },
]
export const LEADING_OPTIONS: { value: Leading; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'normal', label: 'Normal' },
  { value: 'relaxed', label: 'Relaxed' },
]
export const MEASURE_OPTIONS: { value: Measure; label: string }[] = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
]
export const WEIGHT_OPTIONS: { value: TextWeight; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'regular', label: 'Regular' },
  { value: 'medium', label: 'Medium' },
  { value: 'bold', label: 'Bold' },
]
export const SPACING_OPTIONS: { value: Spacing; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
  { value: 'wider', label: 'Wider' },
]
export const MARGIN_OPTIONS: { value: Margins; label: string }[] = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
]
export const LAYOUT_OPTIONS: { value: ReaderLayout; label: string }[] = [
  { value: 'pages', label: 'Pages' },
  { value: 'scroll', label: 'Scroll' },
]
export const PROGRESS_OPTIONS: { value: ProgressMode; label: string }[] = [
  { value: 'page', label: 'Page' },
  { value: 'percent', label: 'Percent' },
  { value: 'time', label: 'Time left' },
]

/**
 * The names the reading settings show for each choice, in the reader's language. The options' `label`s above are the
 * English the home page's preview of the settings shows.
 */
export const THEME_NAMES: Record<ReaderTheme, MessageDescriptor> = {
  light: msg`Light`,
  sepia: msg`Sepia`,
  dark: msg`Dark`,
  'contrast-light': msg({ message: 'Black on white', comment: 'A high-contrast reading theme: black text on white' }),
  'contrast-dark': msg({ message: 'White on black', comment: 'A high-contrast reading theme: white text on black' }),
  custom: msg({ message: 'Custom', comment: 'A reading theme in the paper and text colours the reader chooses' }),
}
export const LEADING_NAMES: Record<Leading, MessageDescriptor> = {
  compact: msg`Compact`,
  normal: msg({ message: 'Normal', comment: 'Line spacing between compact and relaxed' }),
  relaxed: msg`Relaxed`,
}
export const MEASURE_NAMES: Record<Measure, MessageDescriptor> = {
  narrow: msg`Narrow`,
  normal: msg({ message: 'Normal', comment: 'Page width between narrow and wide' }),
  wide: msg`Wide`,
}
export const WEIGHT_NAMES: Record<TextWeight, MessageDescriptor> = {
  light: msg({ message: 'Light', context: 'text weight', comment: 'Text drawn thinner than usual' }),
  regular: msg({ message: 'Regular', comment: 'Text weight between light and medium' }),
  medium: msg({ message: 'Medium', comment: 'Text weight between regular and bold' }),
  bold: msg({ message: 'Bold', comment: 'Text drawn heavier than usual' }),
}
export const SPACING_NAMES: Record<Spacing, MessageDescriptor> = {
  normal: msg({ message: 'Normal', context: 'text spacing', comment: 'The usual space between letters or words' }),
  wide: msg({ message: 'Wide', context: 'text spacing', comment: 'More space between letters or words' }),
  wider: msg({ message: 'Wider', comment: 'The most space between letters or words' }),
}
export const MARGIN_NAMES: Record<Margins, MessageDescriptor> = {
  narrow: msg({ message: 'Narrow', context: 'margins', comment: 'Narrow margins at the sides of the page' }),
  normal: msg({ message: 'Normal', context: 'margins', comment: 'The usual margins at the sides of the page' }),
  wide: msg({ message: 'Wide', context: 'margins', comment: 'Wide margins at the sides of the page' }),
}
export const LAYOUT_NAMES: Record<ReaderLayout, MessageDescriptor> = {
  pages: msg({ message: 'Pages', comment: 'Reading mode: one page at a time' }),
  scroll: msg({ message: 'Scroll', comment: 'Reading mode: the pages in one scrolling column' }),
}
export const PROGRESS_NAMES: Record<ProgressMode, MessageDescriptor> = {
  page: msg({ message: 'Page', comment: 'What the progress line shows: the page in the chapter' }),
  percent: msg`Percent`,
  time: msg`Time left`,
}

export const DEFAULT_PREFS: ReaderPrefs = {
  theme: 'light',
  font: 'literata',
  ownFont: false,
  fontSize: 19,
  leading: 'normal',
  measure: 'normal',
  layout: 'pages',
  progress: 'page',
  sidebarHidden: false,
  askOpen: false,
  justify: true,
  custom: null,
  eink: false,
  spread: false,
  vertical: true,
  ruler: false,
  weight: 'regular',
  letterSpacing: 'normal',
  wordSpacing: 'normal',
  margins: 'normal',
}

/** The media query a system matches when its user asks for more contrast, as with Increase contrast on macOS or iOS. */
export const MORE_CONTRAST_QUERY = '(prefers-contrast: more)'

/**
 * The media query a screen that redraws slowly matches, as CSS Media Queries 4 defines it for e-ink. Few e-ink browsers
 * report it yet; where one does, the e-ink display starts on.
 */
export const SLOW_SCREEN_QUERY = '(update: slow)'

/**
 * How the site looks when the reader opens: dark or light, whether the system asks for more contrast, and whether the
 * screen redraws slowly.
 */
export interface SiteLook {
  dark: boolean
  moreContrast: boolean
  slowScreen: boolean
}

/** How the site looks now: its dark class, and what the system says of contrast and the screen. Browser only. */
export function siteLook(): SiteLook {
  return {
    dark: document.documentElement.classList.contains('dark'),
    moreContrast: window.matchMedia(MORE_CONTRAST_QUERY).matches,
    slowScreen: window.matchMedia(SLOW_SCREEN_QUERY).matches,
  }
}

/** The theme the reader starts in when nothing is saved: the site's own dark or light, in high contrast if asked. */
export function defaultTheme(site: Pick<SiteLook, 'dark' | 'moreContrast'>): ReaderTheme {
  if (site.moreContrast) return site.dark ? 'contrast-dark' : 'contrast-light'
  return site.dark ? 'dark' : 'light'
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return isOneOf(value, options) ? value : fallback
}

export function parsePrefs(raw: string | null, site: SiteLook): ReaderPrefs {
  let saved: Record<string, unknown> | null = null
  try {
    const value: unknown = raw ? JSON.parse(raw) : null
    if (value && typeof value === 'object') saved = value as Record<string, unknown>
  } catch {}
  if (!saved) return { ...DEFAULT_PREFS, theme: defaultTheme(site), eink: site.slowScreen }
  return {
    theme: oneOf(saved.theme, READER_THEMES, DEFAULT_PREFS.theme),
    font: oneOf(saved.font, READER_FONTS, DEFAULT_PREFS.font),
    ownFont: saved.ownFont === true,
    fontSize: FONT_SIZES.includes(saved.fontSize as never) ? (saved.fontSize as number) : DEFAULT_PREFS.fontSize,
    leading: oneOf(saved.leading, LEADINGS, DEFAULT_PREFS.leading),
    measure: oneOf(saved.measure, MEASURES, DEFAULT_PREFS.measure),
    layout: oneOf(saved.layout, ['pages', 'scroll'], DEFAULT_PREFS.layout),
    progress: oneOf(
      saved.progress,
      PROGRESS_OPTIONS.map((o) => o.value),
      DEFAULT_PREFS.progress,
    ),
    sidebarHidden: saved.sidebarHidden === true,
    askOpen: saved.askOpen === true,
    justify: saved.justify !== false,
    custom: parseCustomColors(saved.custom),
    /** A saved choice wins; prefs saved before the setting existed follow the screen, as no prefs do. */
    eink: typeof saved.eink === 'boolean' ? saved.eink : site.slowScreen,
    spread: saved.spread === true,
    vertical: saved.vertical !== false,
    ruler: saved.ruler === true,
    weight: oneOf(saved.weight, TEXT_WEIGHTS, DEFAULT_PREFS.weight),
    letterSpacing: oneOf(saved.letterSpacing, SPACINGS, DEFAULT_PREFS.letterSpacing),
    wordSpacing: oneOf(saved.wordSpacing, SPACINGS, DEFAULT_PREFS.wordSpacing),
    margins: oneOf(saved.margins, MARGINS, DEFAULT_PREFS.margins),
  }
}

/** The text alignment and hyphenation the reader's paragraphs get, as `--reader-align` and `--reader-hyphens`. */
export function textFlow(justify: boolean): { align: string; hyphens: string } {
  return justify ? { align: 'justify', hyphens: 'auto' } : { align: 'start', hyphens: 'manual' }
}

/** What is asked of the reader's own font, where it draws the text: whether it is variable. */
export type OwnFontInUse = Pick<OwnFont, 'variable'> | null

/** The reader's own font when it draws the text, or null when it is off or none is remembered. */
export const ownFontInUse = <Font extends OwnFontInUse>(prefs: ReaderPrefs, own: Font): Font | null =>
  prefs.ownFont ? own : null

/**
 * The text weights the font can be drawn in: all of them, or two for OpenDyslexic, which has nothing between, and for a
 * font of the reader's own that isn't variable, whose bold the browser draws itself.
 */
export function weightChoices(font: ReaderFont, own: OwnFontInUse = null): readonly TextWeight[] {
  const hasAll = own ? own.variable : font !== 'opendyslexic'
  return hasAll ? TEXT_WEIGHTS : ['regular', 'bold']
}

/** The choice that shows for a saved weight: regular where the font doesn't offer it, so it returns with another font. */
export function shownWeight(font: ReaderFont, weight: TextWeight, own: OwnFontInUse = null): TextWeight {
  return weightChoices(font, own).includes(weight) ? weight : 'regular'
}

/** The `font-weight` the text is drawn in, as `--reader-weight`. */
export const textWeight = (font: ReaderFont, weight: TextWeight, own: OwnFontInUse = null): number =>
  WEIGHT_VALUES[shownWeight(font, weight, own)]

/** The reader's own font as a `font-family` names it. */
export const OWN_FONT_NAME = `"${OWN_FONT_FAMILY}"`

/** The reader's own font, then a built-in one for the letters it lacks. */
export const ownFontFamily = (font: ReaderFont) => `${OWN_FONT_NAME}, ${FONT_FAMILIES[font]}`

/**
 * The variables on `<html>` that say how the book's text is set, which the boot script sets alike before it is drawn.
 * `own` is the font of the reader's own that this browser remembers.
 */
export function textVariables(prefs: ReaderPrefs, own: OwnFontInUse): Record<string, string> {
  const inUse = ownFontInUse(prefs, own)
  const flow = textFlow(prefs.justify)
  return {
    '--reader-font': inUse ? ownFontFamily(prefs.font) : FONT_FAMILIES[prefs.font],
    /** The reader's own font alone, which comes before a vertical book's system fonts; unset when not in use. */
    '--reader-own-font': inUse ? OWN_FONT_NAME : 'initial',
    '--reader-font-size': `${prefs.fontSize}px`,
    '--reader-leading': String(LEADING_VALUES[prefs.leading]),
    '--reader-measure': `${MEASURE_VALUES[prefs.measure]}px`,
    '--reader-align': flow.align,
    '--reader-hyphens': flow.hyphens,
    '--reader-weight': String(textWeight(prefs.font, prefs.weight, inUse)),
    '--reader-letter-spacing': LETTER_SPACING_VALUES[prefs.letterSpacing],
    '--reader-word-spacing': WORD_SPACING_VALUES[prefs.wordSpacing],
    '--reader-margin': String(MARGIN_VALUES[prefs.margins]),
  }
}

export function stepFontSize(size: number, direction: 1 | -1): number {
  const index = FONT_SIZES.indexOf(size as never)
  const next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, (index < 0 ? 2 : index) + direction))]
  return next ?? DEFAULT_PREFS.fontSize
}

export function pickSynced(prefs: ReaderPrefs): SyncedSettings {
  const { theme, font, leading, measure, custom } = prefs
  return custom ? { theme, font, leading, measure, custom } : { theme, font, leading, measure }
}

/** The account's settings on this device's: its custom colours when it has some, and the device's otherwise. */
export function withSynced(prefs: ReaderPrefs, values: SyncedSettings): ReaderPrefs {
  const { theme, font, leading, measure } = values
  return { ...prefs, theme, font, leading, measure, custom: values.custom ?? prefs.custom }
}

export const changesSynced = (patch: Partial<ReaderPrefs>, current: ReaderPrefs) =>
  SYNCED_KEYS.some((k) => k in patch && patch[k] !== current[k]) ||
  ('custom' in patch && !sameCustomColors(patch.custom, current.custom))
