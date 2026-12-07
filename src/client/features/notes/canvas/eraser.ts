import type { Stroke } from '~/shared/notes/format'
import { strokeRadius } from '~/shared/notes/outline'

/** How far the eraser reaches around its path, in page units (2 mm). */
export const ERASER_RADIUS = 20

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** A flat list of [x, y, x, y, …] or [x, y, pressure, …] as a box, reading one point every `step` numbers. */
function boxAround(numbers: readonly number[], step: number): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (let i = 0; i < numbers.length; i += step) {
    const x = numbers[i] as number
    const y = numbers[i + 1] as number
    if (x < box.minX) box.minX = x
    if (x > box.maxX) box.maxX = x
    if (y < box.minY) box.minY = y
    if (y > box.maxY) box.maxY = y
  }
  return box
}

const boxes = new WeakMap<Stroke, Box>()

/** A stroke's bounding box, worked out once per stroke, so most strokes are ruled out without looking at their points. */
function boxOf(stroke: Stroke): Box {
  let box = boxes.get(stroke)
  if (!box) {
    box = boxAround(stroke.points, 3)
    boxes.set(stroke, box)
  }
  return box
}

const overlaps = (a: Box, b: Box, reach: number) =>
  a.minX - reach <= b.maxX && b.minX - reach <= a.maxX && a.minY - reach <= b.maxY && b.minY - reach <= a.maxY

/** The distance from the point (px, py) to the segment from (ax, ay) to (bx, by). */
function pointToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const along = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
  return Math.hypot(px - (ax + along * dx), py - (ay + along * dy))
}

/** Which side of the line through a and b the point c is on: positive, negative, or 0 on it. */
const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
  (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)

/** The distance between two segments: 0 where they cross, else the nearest an end of one comes to the other. */
function segmentToSegment(segment: readonly number[], other: readonly number[]): number {
  const [ax, ay, bx, by] = segment as [number, number, number, number]
  const [cx, cy, dx, dy] = other as [number, number, number, number]
  const crosses =
    side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 &&
    side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0
  if (crosses) return 0
  return Math.min(
    pointToSegment(ax, ay, cx, cy, dx, dy),
    pointToSegment(bx, by, cx, cy, dx, dy),
    pointToSegment(cx, cy, ax, ay, bx, by),
    pointToSegment(dx, dy, ax, ay, bx, by),
  )
}

/**
 * Whether any segment of a stroke's points ([x, y, pressure, …]) comes within `reach` of any segment of the eraser's
 * path ([x, y, …]). A single point is a segment of no length.
 */
function pathsWithin(points: readonly number[], path: readonly number[], reach: number): boolean {
  const strokeSteps = Math.max(1, points.length / 3 - 1)
  const pathSteps = Math.max(1, path.length / 2 - 1)
  for (let i = 0; i < strokeSteps; i++) {
    const strokeEnd = Math.min(i + 1, points.length / 3 - 1)
    const segment = [points[i * 3], points[i * 3 + 1], points[strokeEnd * 3], points[strokeEnd * 3 + 1]] as number[]
    for (let j = 0; j < pathSteps; j++) {
      const pathEnd = Math.min(j + 1, path.length / 2 - 1)
      const other = [path[j * 2], path[j * 2 + 1], path[pathEnd * 2], path[pathEnd * 2 + 1]] as number[]
      if (segmentToSegment(segment, other) <= reach) return true
    }
  }
  return false
}

/**
 * The strokes the eraser touched, by index: any stroke whose drawn ink comes within `radius` page units of the eraser's
 * path, a flat [x, y, x, y, …] in page units.
 */
export function strokesHitBy(strokes: readonly Stroke[], eraserPath: readonly number[], radius: number): Set<number> {
  const hit = new Set<number>()
  const pathBox = boxAround(eraserPath, 2)
  strokes.forEach((stroke, index) => {
    const reach = radius + strokeRadius(stroke)
    if (overlaps(boxOf(stroke), pathBox, reach) && pathsWithin(stroke.points, eraserPath, reach)) hit.add(index)
  })
  return hit
}
