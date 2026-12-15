import { describe, expect, it } from 'vitest'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { GRID_SPACING, PAGE_TEMPLATES, type Ruling, ruling, templateOf } from '~/shared/notes/templates'

/** The heights of a ruling's lines that run across the whole page, thin or heavy. */
const across = ({ lines }: Ruling, heavy: boolean) =>
  lines
    .filter((line) => line.heavy === heavy && line.y1 === line.y2)
    .map((line) => {
      expect([line.x1, line.x2]).toEqual([0, PAGE_WIDTH])
      return line.y1
    })

describe('ruling', () => {
  it('rules a grid every 50 units down the page, then across it, all thin', () => {
    const { lines, dots } = ruling('grid')
    const down = Array.from({ length: 41 }, (_, i) => (i + 1) * GRID_SPACING)
    const rows = Array.from({ length: 59 }, (_, i) => (i + 1) * GRID_SPACING)
    expect(lines).toEqual([
      ...down.map((x) => ({ x1: x, y1: 0, x2: x, y2: PAGE_HEIGHT, heavy: false })),
      ...rows.map((y) => ({ x1: 0, y1: y, x2: PAGE_WIDTH, y2: y, heavy: false })),
    ])
    expect(dots).toEqual([])
  })

  it('rules lines across the page every 80 units, from 250 down to the last above 2900', () => {
    const { lines, dots } = ruling('lined')
    const heights = across({ lines, dots }, false)
    expect(heights).toHaveLength(lines.length)
    expect(heights).toEqual(Array.from({ length: 34 }, (_, i) => 250 + i * 80))
    expect(heights.at(-1)).toBe(2890)
    expect(dots).toEqual([])
  })

  it('puts a dot at each crossing of the grid, and no lines', () => {
    const { lines, dots } = ruling('dotted')
    expect(lines).toEqual([])
    expect(dots).toHaveLength(41 * 59)
    expect(new Set(dots.map((dot) => `${dot.x} ${dot.y}`)).size).toBe(dots.length)
    for (const dot of dots) expect([dot.x % GRID_SPACING, dot.y % GRID_SPACING]).toEqual([0, 0])
  })

  it('divides a Cornell page into a header, a cue column, notes and a summary, with thin rules between the dividers', () => {
    const { lines, dots } = ruling('cornell')
    expect(across({ lines, dots }, true)).toEqual([300, 2400])
    expect(lines.filter((line) => line.x1 === line.x2)).toEqual([{ x1: 630, y1: 300, x2: 630, y2: 2400, heavy: true }])
    expect(across({ lines, dots }, false)).toEqual(Array.from({ length: 26 }, (_, i) => 380 + i * 80))
    expect(dots).toEqual([])
  })

  it('leaves a blank page blank', () => {
    expect(ruling('blank')).toEqual({ lines: [], dots: [] })
  })

  it.each(PAGE_TEMPLATES)('keeps every line and dot of %s on the page', (template) => {
    const { lines, dots } = ruling(template)
    const points = [
      ...dots,
      ...lines.flatMap(({ x1, y1, x2, y2 }) => [
        { x: x1, y: y1 },
        { x: x2, y: y2 },
      ]),
    ]
    for (const { x, y } of points) {
      expect(x >= 0 && x <= PAGE_WIDTH && y >= 0 && y <= PAGE_HEIGHT, `${x}, ${y}`).toBe(true)
    }
  })
})

describe('templateOf', () => {
  it('reads a page without a template, as pages were before templates, as a grid', () => {
    expect(templateOf({})).toBe('grid')
    expect(templateOf({ template: 'lined' })).toBe('lined')
  })
})
