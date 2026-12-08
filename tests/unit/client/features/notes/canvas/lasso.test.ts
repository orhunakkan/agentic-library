import { describe, expect, it } from 'vitest'
import { addLassoPoint, LASSO_STEP, strokesInLasso } from '~/client/features/notes/canvas/lasso'
import type { Stroke } from '~/shared/notes/format'

/** A pen stroke through the points [x, y, x, y, …], each at middling pressure. */
const through = (...coordinates: number[]): Stroke => {
  const points: number[] = []
  for (let i = 0; i < coordinates.length; i += 2)
    points.push(coordinates[i] as number, coordinates[i + 1] as number, 50)
  return { tool: 'pen', color: 'ink', width: 'fine', points }
}

/** A square loop from (100, 100) to (500, 500), drawn clockwise. */
const SQUARE = [100, 100, 500, 100, 500, 500, 100, 500]

describe('strokesInLasso', () => {
  it('selects a stroke inside the loop and leaves one outside it', () => {
    const inside = through(200, 200, 300, 300, 400, 250)
    const outside = through(700, 700, 800, 800)
    expect(strokesInLasso([outside, inside], SQUARE)).toEqual(new Set([1]))
  })

  it('selects a stroke with half its points inside, but not one with fewer', () => {
    const halfIn = through(300, 300, 400, 400, 600, 300, 700, 400)
    const thirdIn = through(300, 300, 600, 300, 700, 400)
    expect(strokesInLasso([halfIn, thirdIn], SQUARE)).toEqual(new Set([0]))
  })

  it('leaves a stroke that only crosses the loop, with its points on either side', () => {
    const crossing = through(50, 300, 600, 300)
    expect(strokesInLasso([crossing], SQUARE)).toEqual(new Set())
  })

  it('closes the loop from its last point to its first, so an open loop still selects', () => {
    const open = [100, 100, 500, 100, 500, 500, 100, 500, 100, 140]
    expect(strokesInLasso([through(300, 300)], open)).toEqual(new Set([0]))
  })

  it('selects in both lobes of a figure-eight, by the even-odd rule', () => {
    /** Two triangles that meet where the loop crosses itself at (300, 300). */
    const eight = [100, 100, 500, 500, 500, 100, 100, 500]
    const left = through(150, 280, 160, 320)
    const right = through(450, 280, 440, 320)
    const above = through(300, 150, 320, 160)
    expect(strokesInLasso([left, right, above], eight)).toEqual(new Set([0, 1]))
  })

  it('selects nothing with a lasso of fewer than three points', () => {
    const stroke = through(300, 300)
    expect(strokesInLasso([stroke], [100, 100, 500, 500])).toEqual(new Set())
    expect(strokesInLasso([stroke], [300, 300])).toEqual(new Set())
    expect(strokesInLasso([stroke], [])).toEqual(new Set())
  })

  it('selects nothing on an empty page', () => {
    expect(strokesInLasso([], SQUARE)).toEqual(new Set())
  })
})

describe('addLassoPoint', () => {
  it(`keeps a point only once the pen is ${LASSO_STEP} units or more from the last one kept`, () => {
    const path = [100, 100]
    addLassoPoint(path, 101, 102)
    addLassoPoint(path, 102, 103)
    expect(path).toEqual([100, 100])
    addLassoPoint(path, 103, 103)
    expect(path).toEqual([100, 100, 103, 103])
    addLassoPoint(path, 103, 103)
    expect(path).toEqual([100, 100, 103, 103])
  })

  it('keeps a loop drawn with many close points to a few', () => {
    const path = [0, 0]
    for (let i = 1; i <= 1000; i++) addLassoPoint(path, i * 0.5, 0)
    expect(path.length / 2).toBeLessThanOrEqual(1 + 500 / LASSO_STEP + 1)
  })
})
