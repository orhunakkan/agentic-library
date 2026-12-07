import { describe, expect, it } from 'vitest'
import type { Stroke } from '~/shared/notes/format'
import { inDrawOrder, outlineCurves, strokeOutline } from '~/shared/notes/outline'

/** How far the outline reaches above and below its middle: the stroke's thickness for a horizontal line. */
function thickness(outline: readonly (readonly number[])[]): number {
  const ys = outline.map((point) => point[1] as number)
  return Math.max(...ys) - Math.min(...ys)
}

const horizontal = (pressure: number, width: Stroke['width'] = 'medium'): Stroke => ({
  tool: 'pen',
  color: 'ink',
  width,
  points: Array.from({ length: 20 }, (_, i) => [100 + i * 20, 500, pressure]).flat(),
})

describe('strokeOutline', () => {
  it('draws a harder-pressed pen stroke wider', () => {
    const light = thickness(strokeOutline(horizontal(10)))
    const hard = thickness(strokeOutline(horizontal(90)))
    expect(hard).toBeGreaterThan(light * 1.5)
  })

  it('draws a bold pen wider than a fine one at the same pressure', () => {
    expect(thickness(strokeOutline(horizontal(50, 'bold')))).toBeGreaterThan(
      thickness(strokeOutline(horizontal(50, 'fine'))) * 1.5,
    )
  })

  it('draws a one-point stroke as a dot around the point', () => {
    const dot = strokeOutline({ tool: 'pen', color: 'ink', width: 'medium', points: [300, 400, 50] })
    expect(dot.length).toBeGreaterThan(4)
    const xs = dot.map((point) => point[0] as number)
    const ys = dot.map((point) => point[1] as number)
    expect(Math.min(...xs)).toBeLessThan(300)
    expect(Math.max(...xs)).toBeGreaterThan(300)
    expect(Math.min(...ys)).toBeLessThan(400)
    expect(Math.max(...ys)).toBeGreaterThan(400)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(30)
  })

  it('draws a highlighter wide and the same width whatever the pressure or stored width', () => {
    const highlighter = (pressure: number, width: Stroke['width']): Stroke => ({
      ...horizontal(pressure, width),
      tool: 'highlighter',
      color: 'yellow',
    })
    const soft = thickness(strokeOutline(highlighter(10, 'fine')))
    expect(soft).toBeGreaterThan(thickness(strokeOutline(horizontal(90, 'bold'))))
    expect(thickness(strokeOutline(highlighter(90, 'bold')))).toBeCloseTo(soft, 0)
  })

  it('works out a stroke once and reuses it', () => {
    const stroke = horizontal(50)
    expect(strokeOutline(stroke)).toBe(strokeOutline(stroke))
  })
})

describe('outlineCurves', () => {
  it('starts at the first corner and curves through each corner to the middle of the side after it', () => {
    const triangle = [
      [0, 0],
      [100, 0],
      [0, 60],
    ]
    expect(outlineCurves(triangle)).toEqual({
      start: [0, 0],
      curves: [
        [0, 0, 50, 0],
        [100, 0, 50, 30],
        [0, 60, 0, 30],
      ],
    })
  })

  it('gives a one-corner outline one curve back to itself', () => {
    expect(outlineCurves([[5, 7]])).toEqual({ start: [5, 7], curves: [[5, 7, 5, 7]] })
  })
})

describe('inDrawOrder', () => {
  const pen = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 10, 50] })
  const highlighter = (x: number): Stroke => ({
    tool: 'highlighter',
    color: 'pink',
    width: 'fine',
    points: [x, 10, 50],
  })

  it('puts every highlighter stroke under the pen strokes, each kept in its stored order', () => {
    const strokes = [pen(1), highlighter(2), pen(3), highlighter(4)]
    expect(inDrawOrder(strokes)).toEqual([strokes[1], strokes[3], strokes[0], strokes[2]])
  })

  it('leaves the list it was given as it was', () => {
    const strokes = [pen(1), highlighter(2)]
    inDrawOrder(strokes)
    expect(strokes.map((stroke) => stroke.tool)).toEqual(['pen', 'highlighter'])
  })
})
