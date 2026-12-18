import type { Stroke } from '~/shared/notes/format'
import { strokeRadius } from '~/shared/notes/outline'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { Ink } from '~/shared/notes/palette'
import { type Box, boxOf } from './bounds'

/** The smallest and largest one resize may scale a selection by. */
export const MIN_SCALE = 0.2
export const MAX_SCALE = 5

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The box round the ink of `strokes`: their points' box, widened by each stroke's radius, in page units. */
export function selectionBox(strokes: readonly Stroke[]): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const stroke of strokes) {
    const own = boxOf(stroke)
    const radius = strokeRadius(stroke)
    box.minX = Math.min(box.minX, own.minX - radius)
    box.minY = Math.min(box.minY, own.minY - radius)
    box.maxX = Math.max(box.maxX, own.maxX + radius)
    box.maxY = Math.max(box.maxY, own.maxY + radius)
  }
  return box
}

/**
 * A move along one axis, in whole page units, that keeps [min, max] within [0, size]. A box that already reaches off
 * the page on one side isn't pushed back in by a move the other way: it may only stay or move inwards.
 */
function clampAxis(move: number, min: number, max: number, size: number): number {
  const lowest = Math.ceil(Math.min(0, -min))
  const highest = Math.floor(Math.max(0, size - max))
  return within(Math.round(move), lowest, highest) + 0
}

/** A move of `dx` and `dy` page units, rounded to whole units and limited so that `box` stays on the page. */
export const clampMove = (box: Box, dx: number, dy: number): [number, number] => [
  clampAxis(dx, box.minX, box.maxX, PAGE_WIDTH),
  clampAxis(dy, box.minY, box.maxY, PAGE_HEIGHT),
]

/**
 * Each stroke with its x and y coordinates mapped by `mapX` and `mapY`, as new stroke objects. Pressures stay as they
 * were.
 */
function mapStrokePoints(
  strokes: readonly Stroke[],
  mapX: (x: number) => number,
  mapY: (y: number) => number,
): Stroke[] {
  return strokes.map((stroke) => {
    const points = stroke.points.slice()
    for (let i = 0; i < points.length; i += 3) {
      points[i] = mapX(points[i] as number)
      points[i + 1] = mapY(points[i + 1] as number)
    }
    return { ...stroke, points }
  })
}

/** The strokes moved by whole page units `dx` and `dy`, as new stroke objects. Pressures stay as they were. */
export function moveStrokes(strokes: readonly Stroke[], dx: number, dy: number): Stroke[] {
  return mapStrokePoints(
    strokes,
    (x) => x + dx,
    (y) => y + dy,
  )
}

/**
 * How far one side of a box may grow from `origin` along an axis before it leaves the page: the factor that takes the
 * side from its distance `reach` to the room `room` there is. A side at the origin never moves.
 */
const growthLimit = (reach: number, room: number) => (reach > 0 ? room / reach : Infinity)

/**
 * A resize factor kept from 0.2 to 5, and, when it grows the box, no larger than keeps the box on the page. Shrinking
 * about a point inside the box keeps it inside where it was.
 */
export function clampScale(box: Box, [originX, originY]: readonly [number, number], factor: number): number {
  const kept = within(factor, MIN_SCALE, MAX_SCALE)
  if (kept <= 1) return kept
  const limit = Math.min(
    growthLimit(originX - box.minX, originX),
    growthLimit(box.maxX - originX, PAGE_WIDTH - originX),
    growthLimit(originY - box.minY, originY),
    growthLimit(box.maxY - originY, PAGE_HEIGHT - originY),
  )
  return Math.min(kept, Math.max(1, limit))
}

/**
 * The strokes with their points scaled by `factor` about `origin`, rounded to whole page units and kept on the page, as
 * new stroke objects. Widths and pressures don't change: the format has three named widths.
 */
export function scaleStrokes(
  strokes: readonly Stroke[],
  [originX, originY]: readonly [number, number],
  factor: number,
): Stroke[] {
  const scale = (value: number, origin: number, size: number) =>
    within(Math.round(origin + (value - origin) * factor), 0, size) + 0
  return mapStrokePoints(
    strokes,
    (x) => scale(x, originX, PAGE_WIDTH),
    (y) => scale(y, originY, PAGE_HEIGHT),
  )
}

/**
 * The strokes with those of `ink`'s tool in its colour. A pen colour recolours pen strokes and a highlighter colour
 * highlighter strokes, as green is in both palettes; every other stroke, and one already in the colour, is kept as the
 * same object.
 */
export function recolourStrokes(strokes: readonly Stroke[], ink: Ink): Stroke[] {
  return strokes.map((stroke) =>
    stroke.tool === ink.tool && stroke.color !== ink.color ? ({ ...stroke, color: ink.color } as Stroke) : stroke,
  )
}
