import type { TextDirection } from '~/shared/content/direction'
import type { Direction } from './Page'

/** The article's side padding while it shows a spread, in pixels. */
export const SPREAD_PADDING = 48
/** The article's top and bottom padding while it shows a spread, in pixels. */
export const SPREAD_PADDING_Y = 32
/** The gap between a spread's two columns, and between one spread and the next, in pixels. */
export const SPREAD_GAP = 64
/** The narrowest readable column, in multiples of the type size: about 55 characters. */
const MIN_COLUMN_EMS = 24
/** The least free height a spread needs, in pixels; any shorter and each column holds too few lines. */
const MIN_FREE_HEIGHT = 480

/** What decides whether a spread fits: the reading area and the type. */
export interface SpreadRoom {
  /** The reading area's content width: its `clientWidth` less its own side padding. */
  areaWidth: number
  /** The height the bars leave free for the page's text. */
  freeHeight: number
  fontSize: number
  /** The column width the reader chose, from `MEASURE_VALUES`. */
  measure: number
}

/**
 * Column width for a spread, or null when two readable columns don't fit: each column is the chosen measure, or half
 * of what the article's side padding and the gap leave of the area, whichever is less, rounded down to a whole pixel
 * so spreads sit a whole number of pixels apart.
 */
export function spreadColumn(room: SpreadRoom): number | null {
  if (room.freeHeight < MIN_FREE_HEIGHT) return null
  const column = Math.floor(Math.min(room.measure, (room.areaWidth - 2 * SPREAD_PADDING - SPREAD_GAP) / 2))
  return column < MIN_COLUMN_EMS * room.fontSize ? null : column
}

/** Show another spread of the same page, or turn the page. */
export type SpreadMove = { kind: 'show'; index: number } | { kind: 'turn' }

/** One spread forward or back, turning the page past either end. */
export function spreadStep(direction: Direction, at: { index: number; count: number }): SpreadMove {
  const index = at.index + (direction === 'next' ? 1 : -1)
  return index >= 0 && index < at.count ? { kind: 'show', index } : { kind: 'turn' }
}

/** How many spreads a flow `scrollWidth` wide holds, each `pitch` (area width plus gap) apart. */
export function spreadCount(scrollWidth: number, pitch: number): number {
  return Math.max(1, Math.ceil(scrollWidth / pitch))
}

/** The spread holding a point `inline` px from the flow's start edge (left, or right in an rtl book). */
export function spreadAt(inline: number, pitch: number): number {
  return Math.max(0, Math.floor(inline / pitch))
}

/** The `scrollLeft` that shows spread `index`: negative in a right-to-left book, as browsers count it. */
export function spreadScrollLeft(index: number, pitch: number, progression: TextDirection): number {
  const left = index * pitch
  /** `0 - left`, not `-left`, so the first spread is 0 and not -0. */
  return progression === 'rtl' ? 0 - left : left
}
