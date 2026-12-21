import { describe, expect, it } from 'vitest'
import { ERASER_RADIUS, strokesHitBy } from '~/client/features/notes/canvas/eraser'
import type { Stroke } from '~/shared/notes/format'
import { MAX_STROKES_PER_PAGE } from '~/shared/notes/limits'

const pen = (points: number[], width: Stroke['width'] = 'fine'): Stroke => ({
  tool: 'pen',
  color: 'ink',
  width,
  points,
})

/** A horizontal pen stroke along `y`, from `x0` to `x1`, one point every 10 units. */
const across = (y: number, x0 = 100, x1 = 500): Stroke =>
  pen(Array.from({ length: (x1 - x0) / 10 + 1 }, (_, i) => [x0 + i * 10, y, 50]).flat())

describe('strokesHitBy', () => {
  it('finds the strokes the eraser crosses and ignores the ones it passes by', () => {
    const strokes = [across(100), across(300), across(500), across(300, 1000, 1400)]
    /** A vertical swipe at x = 250, from y = 50 to y = 350. */
    expect(strokesHitBy(strokes, [250, 50, 250, 350], ERASER_RADIUS)).toEqual(new Set([0, 1]))
  })

  it("hits a stroke between two of the eraser's points, not only at them", () => {
    const strokes = [across(300)]
    expect(strokesHitBy(strokes, [300, 0, 300, 1000], ERASER_RADIUS)).toEqual(new Set([0]))
  })

  it('hits a stroke the eraser only grazes within its radius, and not one just outside it', () => {
    const strokes = [across(300)]
    expect(strokesHitBy(strokes, [300, 300 + ERASER_RADIUS, 400, 300 + ERASER_RADIUS], ERASER_RADIUS)).toEqual(
      new Set([0]),
    )
    expect(
      strokesHitBy(strokes, [300, 300 + ERASER_RADIUS + 20, 400, 300 + ERASER_RADIUS + 20], ERASER_RADIUS),
    ).toEqual(new Set())
  })

  it('reaches the edge of a wide stroke, so a highlighter is erased where it shows', () => {
    const highlighter: Stroke = { ...across(300), tool: 'highlighter', color: 'yellow', width: 'bold' }
    expect(
      strokesHitBy([highlighter], [300, 300 + ERASER_RADIUS + 30, 400, 300 + ERASER_RADIUS + 30], ERASER_RADIUS),
    ).toEqual(new Set([0]))
  })

  it('erases a dot, and with a tap rather than a drag', () => {
    const dot = pen([700, 700, 50])
    expect(strokesHitBy([dot], [705, 702], ERASER_RADIUS)).toEqual(new Set([0]))
    expect(strokesHitBy([across(300)], [300, 305], ERASER_RADIUS)).toEqual(new Set([0]))
  })

  it('checks a full page of 10,000 strokes within a frame', () => {
    const strokes = Array.from({ length: MAX_STROKES_PER_PAGE }, (_, i) => {
      const x = (i % 100) * 21
      const y = Math.floor(i / 100) * 29
      return pen(Array.from({ length: 20 }, (_, j) => [x + j, y + (j % 3), 50]).flat())
    })
    strokesHitBy(strokes, [0, 0, 1, 1], ERASER_RADIUS)
    const path = [0, 1500, 2100, 1500, 2100, 1600]
    /**
     * The fastest of five runs: the whole unit suite runs files in parallel, and one run alone can be held up by the
     * machine rather than the hit-test.
     */
    const runs = Array.from({ length: 5 }, () => {
      const started = performance.now()
      strokesHitBy(strokes, path, ERASER_RADIUS)
      return performance.now() - started
    })
    const hit = strokesHitBy(strokes, path, ERASER_RADIUS)
    const elapsed = Math.min(...runs)
    expect(hit.size).toBeGreaterThan(0)
    /** A frame here, and three on CI's shared runners, which are about that much slower with coverage on. */
    expect(elapsed).toBeLessThan(process.env.CI ? 48 : 16)
  })
})
