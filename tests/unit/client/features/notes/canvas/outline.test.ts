import { describe, expect, it } from 'vitest'
import { strokeOutline } from '~/client/features/notes/canvas/outline'
import type { Stroke } from '~/shared/notes/format'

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
