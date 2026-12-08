import { pointCount, type Stroke } from '~/shared/notes/format'
import { boxAround, boxOf, overlaps } from './bounds'

/**
 * How far the pen must go from the last point a lasso kept, in page units (0.4 mm), before it keeps another. A pen
 * reports up to 240 points a second, and each point a lasso keeps is tested against every point on the page.
 */
export const LASSO_STEP = 4

/** Adds (x, y) to a lasso's path [x, y, …], in place, unless it is within `LASSO_STEP` of the last point kept. */
export function addLassoPoint(path: number[], x: number, y: number): void {
  const lastX = path.at(-2)
  const lastY = path.at(-1)
  if (lastX !== undefined && lastY !== undefined && Math.hypot(x - lastX, y - lastY) < LASSO_STEP) return
  path.push(x, y)
}

/**
 * Whether the point (x, y) is inside the loop `lasso` ([x, y, x, y, …], closed from its last point to its first), by
 * the even-odd rule: a ray from the point to the right crosses the loop's edges an odd number of times.
 */
function insideLoop(x: number, y: number, lasso: readonly number[]): boolean {
  let inside = false
  const count = lasso.length / 2
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const ax = lasso[i * 2] as number
    const ay = lasso[i * 2 + 1] as number
    const bx = lasso[j * 2] as number
    const by = lasso[j * 2 + 1] as number
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/**
 * The strokes a lasso selects, by index: those with at least half their points inside the loop, so a loose loop round a
 * word catches it and a stroke that only crosses the loop's edge doesn't. The loop is [x, y, x, y, …] in page units,
 * closed from its last point to its first. Strokes whose box misses the loop's box are ruled out without looking at
 * their points. A lasso of fewer than three points encloses nothing.
 */
export function strokesInLasso(strokes: readonly Stroke[], lasso: readonly number[]): Set<number> {
  const selected = new Set<number>()
  if (lasso.length < 6) return selected
  const lassoBox = boxAround(lasso, 2)
  strokes.forEach((stroke, index) => {
    if (!overlaps(boxOf(stroke), lassoBox, 0)) return
    let inside = 0
    for (let i = 0; i < stroke.points.length; i += 3) {
      if (insideLoop(stroke.points[i] as number, stroke.points[i + 1] as number, lasso)) inside++
    }
    if (inside * 2 >= pointCount(stroke)) selected.add(index)
  })
  return selected
}
