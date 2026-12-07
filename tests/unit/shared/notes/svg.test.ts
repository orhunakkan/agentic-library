import { describe, expect, it } from 'vitest'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { outlineCurves, strokeOutline } from '~/shared/notes/outline'
import { GRID_SPACING, PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, pageShades } from '~/shared/notes/palette'
import { pageSvg } from '~/shared/notes/svg'

const page = (strokes: Stroke[]): NotePage => ({ version: 1, strokes })

const pen: Stroke = { tool: 'pen', color: 'blue', width: 'medium', points: [100, 200, 40, 300, 260, 60, 520, 240, 80] }
const highlighter: Stroke = {
  tool: 'highlighter',
  color: 'yellow',
  width: 'fine',
  points: [100, 400, 50, 600, 400, 50],
}

/** Each element named `tag`, as its whole source text. */
const elements = (svg: string, tag: string): string[] => svg.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? []

/** An attribute's value in one element's source text. */
const attribute = (element: string, name: string): string | undefined =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(element)?.[1]

/** The ink paths: every path but the grid's, which is the one not filled. */
const inkPaths = (svg: string): string[] => elements(svg, 'path').filter((path) => attribute(path, 'fill') !== 'none')

describe('pageSvg', () => {
  it('is an A4 drawing in page units', () => {
    const svg = pageSvg(page([]), { pageColor: 'light' })
    expect(svg).toMatch(
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="210mm" height="297mm" viewBox="0 0 2100 2970">/,
    )
    expect(svg.endsWith('</svg>')).toBe(true)
  })

  it('draws an empty page as the paper and the grid, and nothing else', () => {
    const svg = pageSvg(page([]), { pageColor: 'light' })
    const [paper, ...otherRects] = elements(svg, 'rect')
    expect(otherRects).toEqual([])
    expect(attribute(paper ?? '', 'width')).toBe(String(PAGE_WIDTH))
    expect(attribute(paper ?? '', 'height')).toBe(String(PAGE_HEIGHT))
    expect(attribute(paper ?? '', 'fill')).toBe(pageShades('light').paper)
    const [grid, ...otherPaths] = elements(svg, 'path')
    expect(otherPaths).toEqual([])
    expect(attribute(grid ?? '', 'fill')).toBe('none')
    expect(attribute(grid ?? '', 'stroke')).toBe(pageShades('light').grid)
    expect(attribute(grid ?? '', 'stroke-width')).toBe('1')
  })

  it('draws a grid line every 5 mm across and down the page', () => {
    const grid = elements(pageSvg(page([]), { pageColor: 'light' }), 'path')[0] ?? ''
    const lines = attribute(grid, 'd')?.match(/M[^M]+/g) ?? []
    const columns = PAGE_WIDTH / GRID_SPACING - 1
    const rows = Math.floor((PAGE_HEIGHT - 1) / GRID_SPACING)
    expect(lines).toHaveLength(columns + rows)
    expect(lines[0]?.trim()).toBe(`M${GRID_SPACING} 0V${PAGE_HEIGHT}`)
    expect(lines.at(-1)?.trim()).toBe(`M0 ${rows * GRID_SPACING}H${PAGE_WIDTH}`)
  })

  it('leaves the grid out when asked to', () => {
    const svg = pageSvg(page([pen]), { pageColor: 'light', grid: false })
    expect(elements(svg, 'path')).toHaveLength(1)
    expect(svg).not.toContain('fill="none"')
  })

  it('draws the highlighter strokes before the pen, whatever order they were drawn in', () => {
    const svg = pageSvg(page([pen, highlighter]), { pageColor: 'light' })
    expect(inkPaths(svg).map((path) => attribute(path, 'fill'))).toEqual([
      inkShade(highlighter, 'light'),
      inkShade(pen, 'light'),
    ])
  })

  it('draws on a dark page in the dark page’s shades', () => {
    const svg = pageSvg(page([pen, highlighter]), { pageColor: 'dark' })
    expect(attribute(elements(svg, 'rect')[0] ?? '', 'fill')).toBe(pageShades('dark').paper)
    expect(svg).toContain(`stroke="${pageShades('dark').grid}"`)
    expect(inkPaths(svg).map((path) => attribute(path, 'fill'))).toEqual([
      inkShade(highlighter, 'dark'),
      inkShade(pen, 'dark'),
    ])
  })

  it('makes a highlighter translucent at the page colour’s opacity, and leaves the pen opaque', () => {
    for (const pageColor of ['light', 'dark'] as const) {
      const [marker, ink] = inkPaths(pageSvg(page([pen, highlighter]), { pageColor }))
      expect(attribute(marker ?? '', 'fill-opacity')).toBe(String(HIGHLIGHTER_OPACITY[pageColor]))
      expect(attribute(ink ?? '', 'fill-opacity')).toBeUndefined()
    }
  })

  it('draws a stroke as its smoothed outline, closed, in numbers of one decimal place at most', () => {
    const d = attribute(inkPaths(pageSvg(page([pen]), { pageColor: 'light' }))[0] ?? '', 'd') ?? ''
    const { start, curves } = outlineCurves(strokeOutline(pen))
    const round = (value: number) => Math.round(value * 10) / 10
    expect(d.startsWith(`M${round(start[0])} ${round(start[1])}`)).toBe(true)
    expect(d.match(/Q/g)).toHaveLength(curves.length)
    expect(d.endsWith('Z')).toBe(true)
    const numbers = d.match(/-?[\d.]+/g) ?? []
    expect(numbers).toHaveLength(2 + curves.length * 4)
    for (const number of numbers) expect(number).toMatch(/^-?\d+(\.\d)?$/)
    const lastCurve = curves.at(-1) ?? []
    expect(numbers.slice(-4).map(Number)).toEqual(lastCurve.map(round))
  })

  it('holds nothing but shapes: no text, scripts, styles or outside references', () => {
    const svg = pageSvg(page([pen, highlighter]), { pageColor: 'dark' })
    const tags = new Set([...svg.matchAll(/<\/?([a-z]+)/g)].map((match) => match[1]))
    expect([...tags].sort()).toEqual(['path', 'rect', 'svg'])
    expect(svg).not.toMatch(/href|url\(|style/i)
  })
})
