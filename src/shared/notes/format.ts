import { exactly, isObject, isOneOf } from '../lib/json-shape.ts'
import {
  MAX_POINTS_PER_NOTE,
  MAX_POINTS_PER_STROKE,
  MAX_PRESSURE,
  MAX_STROKES_PER_NOTE,
  NOTE_TITLE_MAX,
} from './limits.ts'
import { PAGE_HEIGHT, PAGE_WIDTH } from './page.ts'
import { HIGHLIGHTER_COLORS, type HighlighterColor, PEN_COLORS, type PenColor } from './palette.ts'

export const STROKE_WIDTHS = ['fine', 'medium', 'bold'] as const
export type StrokeWidth = (typeof STROKE_WIDTHS)[number]

export type Tool = 'pen' | 'highlighter'

interface StrokeBase {
  width: StrokeWidth
  /** Flat [x, y, pressure, x, y, pressure, …]: x and y are integers in page units, pressure an integer 0–100. */
  points: number[]
}

export type PenStroke = StrokeBase & { tool: 'pen'; color: PenColor }

/** A highlighter has one width of its own, so its `width` is kept but not drawn. */
export type HighlighterStroke = StrokeBase & { tool: 'highlighter'; color: HighlighterColor }

export type Stroke = PenStroke | HighlighterStroke

/** A stored note page. `version` lets the format change later without breaking saved notes. */
export interface NotePage {
  version: 1
  strokes: Stroke[]
}

export const EMPTY_PAGE: NotePage = { version: 1, strokes: [] }

/** How many points a stroke holds: its flat list has three numbers a point. */
export const pointCount = (stroke: Pick<Stroke, 'points'>): number => stroke.points.length / 3

const STROKE_KEYS = ['tool', 'color', 'width', 'points'] as const

const inRange = (value: unknown, max: number): boolean =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max

/** Whether `points` is a non-empty flat list of whole points, each inside the page with a pressure in range. */
function arePoints(points: unknown): points is number[] {
  if (!Array.isArray(points) || points.length === 0 || points.length % 3 !== 0) return false
  if (points.length / 3 > MAX_POINTS_PER_STROKE) return false
  for (let i = 0; i < points.length; i += 3) {
    if (!inRange(points[i], PAGE_WIDTH) || !inRange(points[i + 1], PAGE_HEIGHT)) return false
    if (!inRange(points[i + 2], MAX_PRESSURE)) return false
  }
  return true
}

function parseStroke(value: unknown): Stroke | null {
  if (!isObject(value) || !exactly(value, STROKE_KEYS)) return null
  const { tool, color, width, points } = value
  if (!isOneOf(width, STROKE_WIDTHS) || !arePoints(points)) return null
  if (tool === 'pen' && isOneOf(color, PEN_COLORS)) return { tool, color, width, points }
  if (tool === 'highlighter' && isOneOf(color, HIGHLIGHTER_COLORS)) return { tool, color, width, points }
  return null
}

/**
 * Reads a value as a note page, or null when it isn't one: a wrong version, an unknown tool, colour or width, a point
 * off the page, or anything over a limit. The server runs it on every page it is sent.
 */
export function parseNotePage(value: unknown): NotePage | null {
  if (!isObject(value) || !exactly(value, ['version', 'strokes'])) return null
  if (value.version !== 1 || !Array.isArray(value.strokes)) return null
  if (value.strokes.length > MAX_STROKES_PER_NOTE) return null
  const strokes: Stroke[] = []
  let points = 0
  for (const raw of value.strokes) {
    const stroke = parseStroke(raw)
    if (!stroke) return null
    points += pointCount(stroke)
    if (points > MAX_POINTS_PER_NOTE) return null
    strokes.push(stroke)
  }
  return { version: 1, strokes }
}

/** Splits a stroke into strokes of at most 2,000 points each, every one with the original tool, colour and width. */
export function splitStroke<S extends Stroke>(stroke: S): S[] {
  const size = MAX_POINTS_PER_STROKE * 3
  if (stroke.points.length <= size) return [stroke]
  const parts: S[] = []
  for (let start = 0; start < stroke.points.length; start += size) {
    parts.push({ ...stroke, points: stroke.points.slice(start, start + size) })
  }
  return parts
}

/**
 * Reads a note title: the cleaned text, null for no title (empty, blank or null), or undefined when it isn't a title
 * at all (not text, or over 100 characters once cleaned).
 */
export function parseNoteTitle(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string' || !value.isWellFormed()) return undefined
  const title = value
    .normalize('NFC')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (!title) return null
  return [...title].length <= NOTE_TITLE_MAX ? title : undefined
}
