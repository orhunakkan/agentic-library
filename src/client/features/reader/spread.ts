import type { TextDirection } from '~/shared/content/direction'
import type { Direction, SpreadLayout } from './Page'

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

/** A vertical page's top padding, clear of the bookmark ribbon, and its bottom padding, in pixels. */
const VERTICAL_PADDING_TOP = 48
const VERTICAL_PADDING_BOTTOM = 32
/** The least height of a vertical page's screen, in pixels, which a low window scrolls to show. */
export const VERTICAL_MIN_HEIGHT = 240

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

/**
 * The screen a vertical page shows at a time: as wide as the sheet, and as tall as `room`, the height from the article's
 * top to the page bar, less the article's padding. A vertical page always shows so, however little room there is.
 */
export function verticalScreen({ width, room }: { width: number; room: number }): SpreadLayout {
  const height = Math.floor(room - VERTICAL_PADDING_TOP - VERTICAL_PADDING_BOTTOM)
  return { axis: 'down', column: width, height: Math.max(VERTICAL_MIN_HEIGHT, height) }
}

/**
 * The way a page's spreads follow one another: side by side, as its progression goes, for two columns; or one below
 * another, for the screens of vertical text.
 */
export interface SpreadWay {
  axis: SpreadLayout['axis']
  progression: TextDirection
}

/** The edges of a box on screen. */
type Edges = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

/** How far a box is from the edge of the flow its spreads start at; below zero in a spread before the one shown. */
export function startOffset(way: SpreadWay, flow: Edges, box: Edges): number {
  if (way.axis === 'down') return box.top - flow.top
  return way.progression === 'rtl' ? flow.right - box.right : box.left - flow.left
}

/** Whether any of a box shows in the spread shown. */
export const inFlow = (way: SpreadWay, flow: Edges, box: Edges): boolean =>
  way.axis === 'down' ? box.bottom > flow.top && box.top < flow.bottom : box.right > flow.left && box.left < flow.right

/** Show another spread of the same page, or turn the page. */
export type SpreadMove = { kind: 'show'; index: number } | { kind: 'turn' }

/** One spread forward or back, turning the page past either end. */
export function spreadStep(direction: Direction, at: { index: number; count: number }): SpreadMove {
  const index = at.index + (direction === 'next' ? 1 : -1)
  return index >= 0 && index < at.count ? { kind: 'show', index } : { kind: 'turn' }
}

/** How many spreads a flow `length` long holds along their way, each `pitch` (a spread plus the gap) apart. */
export function spreadCount(length: number, pitch: number): number {
  return Math.max(1, Math.ceil(length / pitch))
}

/** The spread holding a point `offset` px from the flow's start edge (see startOffset). */
export function spreadAt(offset: number, pitch: number): number {
  return Math.max(0, Math.floor(offset / pitch))
}

/**
 * The scroll that shows spread `index`: the `scrollTop` in vertical text, or else the `scrollLeft`, which is negative in
 * a right-to-left book, as browsers count it.
 */
export function spreadScroll(index: number, pitch: number, way: SpreadWay): number {
  const scroll = index * pitch
  /** `0 - scroll`, not `-scroll`, so the first spread is 0 and not -0. */
  return way.axis === 'across' && way.progression === 'rtl' ? 0 - scroll : scroll
}
