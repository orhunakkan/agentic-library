import type { PagePosition } from '../content/position.ts'
import { contrast, hexRgb } from '../lib/contrast.ts'
import { exactly, isObject, isOneOf, only } from '../lib/json-shape.ts'

export const READER_THEMES = ['light', 'sepia', 'dark', 'contrast-light', 'contrast-dark', 'custom'] as const
export const READER_FONTS = ['literata', 'source-serif', 'geist', 'atkinson', 'opendyslexic'] as const
export const LEADINGS = ['compact', 'normal', 'relaxed'] as const
export const MEASURES = ['narrow', 'normal', 'wide'] as const

/** A custom theme's colours, lowercase `#rrggbb`, at least MIN_CUSTOM_CONTRAST apart. */
export interface CustomColors {
  paper: string
  ink: string
}

/**
 * The least contrast a custom theme's ink may have on its paper. Above WCAG AA's 4.5:1 for text, because the rest of
 * the theme is derived from the pair: below about 7.5:1, no highlight, read-aloud mark or accent tint fits between the
 * paper and the ink that both shows on the paper and keeps the ink at 4.5:1 on it. custom-theme.test.ts checks every
 * rule on pairs from here up.
 */
export const MIN_CUSTOM_CONTRAST = 7.5

const HEX_COLOR = /^#[0-9a-f]{6}$/
const isHexColor = (value: unknown): value is string => typeof value === 'string' && HEX_COLOR.test(value)

/** A custom theme's paper and ink, or null unless both are lowercase `#rrggbb` and readable on each other. */
export function parseCustomColors(value: unknown): CustomColors | null {
  if (!isObject(value) || !exactly(value, ['paper', 'ink'])) return null
  const { paper, ink } = value
  if (!isHexColor(paper) || !isHexColor(ink)) return null
  if (contrast(hexRgb(paper), hexRgb(ink)) < MIN_CUSTOM_CONTRAST) return null
  return { paper, ink }
}

/** Whether two custom themes, or the lack of one, have the same paper and ink. */
export const sameCustomColors = (a: CustomColors | null | undefined, b: CustomColors | null | undefined) =>
  a?.paper === b?.paper && a?.ink === b?.ink

export interface SyncedSettings {
  theme: (typeof READER_THEMES)[number]
  font: (typeof READER_FONTS)[number]
  leading: (typeof LEADINGS)[number]
  measure: (typeof MEASURES)[number]
  /** The custom theme's colours, once the reader has chosen some; settings stored before them have none. */
  custom?: CustomColors
}

const SETTINGS_KEYS = ['theme', 'font', 'leading', 'measure'] as const

export function parseSyncedSettings(value: unknown): SyncedSettings | null {
  if (!isObject(value) || !only(value, [...SETTINGS_KEYS, 'custom']) || !SETTINGS_KEYS.every((k) => k in value))
    return null
  const { theme, font, leading, measure } = value
  if (
    !isOneOf(theme, READER_THEMES) ||
    !isOneOf(font, READER_FONTS) ||
    !isOneOf(leading, LEADINGS) ||
    !isOneOf(measure, MEASURES)
  )
    return null
  if (!('custom' in value)) return { theme, font, leading, measure }
  const custom = parseCustomColors(value.custom)
  return custom && { theme, font, leading, measure, custom }
}

export const MAX_BATCH_ITEMS = 20
export const READ_LIMITS = { reading: 50, listening: 100 } as const

export interface ReadingWrite {
  book: string
  position: PagePosition
  at: number
}
export type ListeningWrite =
  | { book: string; kind: 'episode'; episode: string; positionMs: number | null; at: number }
  | { book: string; kind: 'voice'; position: PagePosition | null; offset: number; at: number }
export interface SettingsWrite {
  values: SyncedSettings
  at: number
}
export interface TimeWrite {
  id: string
  kind: 'reading' | 'listening'
  day: string
  seconds: number
  at: number
  /** The book read or listened to, or null when there was none, such as a repository file read aloud. */
  book: string | null
  /** When the session started, in epoch ms; null only from a tab still running the release before sessions had one. */
  startedAt: number | null
  /** The words of the pages read through in the session, as the page speed rule counts them; 0 when listening. */
  words: number
  /** The seconds those pages took. */
  wordSeconds: number
}
export interface SyncBatch {
  reading?: ReadingWrite[]
  listening?: ListeningWrite[]
  settings?: SettingsWrite
  time?: TimeWrite[]
  zone?: string
}

export interface ReadingPlace {
  book: string
  bookTitle: string
  chapterTitle: string
  href: string
  label: string
  position: PagePosition
  at: number
  device: string
}
export type ListeningPlace =
  | { book: string; kind: 'episode'; episode: string; positionMs: number | null; at: number; device: string }
  | {
      book: string
      kind: 'voice'
      chapter: number
      position: PagePosition | null
      offset: number
      at: number
      device: string
    }
export interface SettingsPlace {
  values: SyncedSettings
  at: number
  device: string
}

export type SyncState =
  | { state: 'signed_out' }
  | { state: 'unavailable' }
  | { state: 'ready'; reading: ReadingPlace[]; listening: ListeningPlace[]; settings: SettingsPlace | null }

type Keyed =
  | Pick<TimeWrite, 'id' | 'seconds'>
  | Pick<ReadingWrite, 'book' | 'position'>
  | Pick<Extract<ListeningWrite, { kind: 'episode' }>, 'book' | 'kind' | 'episode'>
  | Pick<Extract<ListeningWrite, { kind: 'voice' }>, 'book' | 'kind'>

export function itemKey(item: Keyed | 'settings'): string {
  if (item === 'settings') return 'settings'
  if ('seconds' in item) return `t:${item.id}`
  if (!('kind' in item)) return `r:${item.book}`
  return item.kind === 'episode' ? `e:${item.book}:${item.episode}` : `v:${item.book}`
}

export const isNewer = (a: number, b: number) => a > b
