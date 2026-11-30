import { getStroke, type StrokeOptions } from 'perfect-freehand'
import type { Stroke, StrokeWidth } from '~/shared/notes/format'
import { MAX_PRESSURE } from '~/shared/notes/limits'

/** A pen stroke's diameter in page units (0.1 mm) at middling pressure, by its width. */
const PEN_SIZES: Record<StrokeWidth, number> = { fine: 8, medium: 14, bold: 24 }

/** The highlighter's one width, 8 mm, which pressure doesn't change. */
const HIGHLIGHTER_SIZE = 80

const PEN: StrokeOptions = { thinning: 0.6, smoothing: 0.5, streamline: 0.3, simulatePressure: false }
const HIGHLIGHTER: StrokeOptions = { thinning: 0, smoothing: 0.5, streamline: 0.3, simulatePressure: false }

const optionsFor = (stroke: Stroke, complete: boolean): StrokeOptions =>
  stroke.tool === 'pen'
    ? { ...PEN, size: PEN_SIZES[stroke.width], last: complete }
    : { ...HIGHLIGHTER, size: HIGHLIGHTER_SIZE, last: complete }

/** The stroke's points as perfect-freehand reads them: [x, y, pressure from 0 to 1]. */
function inputPoints(points: readonly number[]): number[][] {
  const input: number[][] = []
  for (let i = 0; i < points.length; i += 3) {
    input.push([points[i] as number, points[i + 1] as number, (points[i + 2] as number) / MAX_PRESSURE])
  }
  return input
}

/**
 * The outline of a stroke, as a polygon in page units: its width follows the pen's pressure, and a stroke of one
 * point is a dot. `complete` is false for a stroke still being drawn, whose end isn't tapered yet.
 */
export const outlineOf = (stroke: Stroke, complete: boolean): number[][] =>
  getStroke(inputPoints(stroke.points), optionsFor(stroke, complete))

const outlines = new WeakMap<Stroke, number[][]>()

/** The outline of a finished stroke, worked out once per stroke and kept while the stroke is. */
export function strokeOutline(stroke: Stroke): number[][] {
  let outline = outlines.get(stroke)
  if (!outline) {
    outline = outlineOf(stroke, true)
    outlines.set(stroke, outline)
  }
  return outline
}

/** How far a stroke reaches either side of its points, in page units: half its drawn width at full pressure. */
export const strokeRadius = (stroke: Stroke): number =>
  (stroke.tool === 'pen' ? PEN_SIZES[stroke.width] : HIGHLIGHTER_SIZE) / 2
