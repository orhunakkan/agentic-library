import { describe, expect, it } from 'vitest'
import { boxAround, boxOf, overlaps } from '~/client/features/notes/canvas/bounds'
import type { Stroke } from '~/shared/notes/format'

const pen = (points: number[]): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points })

describe('boxAround', () => {
  it('bounds a flat list of points, reading one point every `step` numbers', () => {
    expect(boxAround([10, 20, 50, 40, 5, 50, 30, 60, 50], 3)).toEqual({ minX: 10, minY: 5, maxX: 40, maxY: 60 })
    expect(boxAround([10, 20, 40, 5], 2)).toEqual({ minX: 10, minY: 5, maxX: 40, maxY: 20 })
  })
})

describe('boxOf', () => {
  it("is a stroke's bounding box, ignoring pressure", () => {
    expect(boxOf(pen([100, 300, 90, 400, 200, 10]))).toEqual({ minX: 100, minY: 200, maxX: 400, maxY: 300 })
  })

  it('works a stroke out once, and the same box comes back after', () => {
    const stroke = pen([1, 2, 50])
    expect(boxOf(stroke)).toBe(boxOf(stroke))
  })
})

describe('overlaps', () => {
  const box = { minX: 100, minY: 100, maxX: 200, maxY: 200 }

  it('is true for boxes that share a part, and false for boxes apart', () => {
    expect(overlaps(box, { minX: 150, minY: 150, maxX: 300, maxY: 300 }, 0)).toBe(true)
    expect(overlaps(box, { minX: 210, minY: 100, maxX: 300, maxY: 200 }, 0)).toBe(false)
    expect(overlaps(box, { minX: 100, minY: 210, maxX: 200, maxY: 300 }, 0)).toBe(false)
  })

  it('counts boxes within `reach` of each other as overlapping', () => {
    expect(overlaps(box, { minX: 210, minY: 100, maxX: 300, maxY: 200 }, 10)).toBe(true)
    expect(overlaps({ minX: 0, minY: 0, maxX: 90, maxY: 90 }, box, 10)).toBe(true)
    expect(overlaps({ minX: 0, minY: 0, maxX: 89, maxY: 89 }, box, 10)).toBe(false)
  })
})
