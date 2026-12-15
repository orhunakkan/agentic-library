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

export type ReaderTheme = (typeof READER_THEMES)[number]
export type Leading = (typeof LEADINGS)[number]
export type Measure = (typeof MEASURES)[number]
export type ReaderFont = (typeof READER_FONTS)[number]
export type ReaderLayout = 'pages' | 'scroll'
/** What the reader's progress line shows: the page in the chapter, the percentage of the book, or the time left. */
export type ProgressMode = 'page' | 'percent' | 'time'

export interface ReaderPrefs {
  theme: ReaderTheme
  font: ReaderFont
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
   * Whether the reading ruler shows: a clear band a line and a half tall, with the page above and below it dimmed. A
   * help for keeping one's place on this device, so it stays here.
   */
  ruler: boolean
}

export const PREFS_KEY = 'reader-prefs'
export const PREFS_AT_KEY = 'reader-prefs-at'
/** The custom theme's tokens as `applyPrefs` last set them, which the boot script copies onto the page. */
export const CUSTOM_TOKENS_KEY = 'reader-custom-tokens'
const SYNCED_KEYS = ['theme', 'font', 'leading', 'measure'] as const
export const FONT_SIZES = [15, 17, 19, 21, 23, 25, 27, 30, 34, 38, 44] as const
export const LEADING_VALUES: Record<Leading, number> = { compact: 1.6, normal: 1.85, relaxed: 2.15 }
export const MEASURE_VALUES: Record<Measure, number> = { narrow: 560, normal: 660, wide: 780 }
export const FONT_FAMILIES: Record<ReaderFont, string> = {
  literata: '"Literata Variable", ui-serif, Georgia, serif',
  'source-serif': '"Source Serif 4 Variable", ui-serif, Georgia, serif',
  geist: '"Geist Variable", ui-sans-serif, system-ui, sans-serif',
  atkinson: '"Atkinson Hyperlegible Next Variable", ui-sans-serif, system-ui, sans-serif',
  opendyslexic: '"OpenDyslexic", ui-sans-serif, system-ui, sans-serif',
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
  ruler: false,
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
    ruler: saved.ruler === true,
  }
}

/** The text alignment and hyphenation the reader's paragraphs get, as `--reader-align` and `--reader-hyphens`. */
export function textFlow(justify: boolean): { align: string; hyphens: string } {
  return justify ? { align: 'justify', hyphens: 'auto' } : { align: 'start', hyphens: 'manual' }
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
