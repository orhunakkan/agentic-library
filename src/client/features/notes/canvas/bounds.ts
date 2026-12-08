import type { Stroke } from '~/shared/notes/format'

/** A box on the page, in page units. */
export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** A flat list of [x, y, x, y, …] or [x, y, pressure, …] as a box, reading one point every `step` numbers. */
export function boxAround(numbers: readonly number[], step: number): Box {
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
export function boxOf(stroke: Stroke): Box {
  let box = boxes.get(stroke)
  if (!box) {
    box = boxAround(stroke.points, 3)
    boxes.set(stroke, box)
  }
  return box
}

/** Whether two boxes share a part, or come within `reach` page units of each other. */
export const overlaps = (a: Box, b: Box, reach: number) =>
  a.minX - reach <= b.maxX && b.minX - reach <= a.maxX && a.minY - reach <= b.maxY && b.minY - reach <= a.maxY
