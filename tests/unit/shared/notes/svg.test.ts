import { describe, expect, it } from 'vitest'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { outlineCurves, strokeOutline } from '~/shared/notes/outline'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, pageShades } from '~/shared/notes/palette'
import { pageSvg } from '~/shared/notes/svg'
import { GRID_SPACING, type PageTemplate, ruling } from '~/shared/notes/templates'

const page = (strokes: Stroke[]): NotePage => ({ version: 1, strokes })

/** A page ruled by `template`, as stored: a grid page names none. */
const ruled = (template: PageTemplate, strokes: Stroke[] = []): NotePage =>
  template === 'grid' ? page(strokes) : { version: 1, strokes, template }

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

/** The ink paths: every path but the ruling's, which are the ones not filled. */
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

  it('draws a grid page exactly as it did before templates', () => {
    let grid = ''
    for (let x = GRID_SPACING; x < PAGE_WIDTH; x += GRID_SPACING) grid += `M${x} 0V${PAGE_HEIGHT}`
    for (let y = GRID_SPACING; y < PAGE_HEIGHT; y += GRID_SPACING) grid += `M0 ${y}H${PAGE_WIDTH}`
    expect(pageSvg(page([]), { pageColor: 'light' })).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 2100 2970">' +
        '<rect width="2100" height="2970" fill="#ffffff"/>' +
        `<path d="${grid}" fill="none" stroke="#dde3ea" stroke-width="1"/></svg>`,
    )
  })

  it('draws a lined page with rules across it and nothing down it', () => {
    const [rules, ...others] = elements(pageSvg(ruled('lined'), { pageColor: 'dark' }), 'path')
    expect(others).toEqual([])
    const heights = ruling('lined').lines.map((line) => line.y1)
    expect(attribute(rules ?? '', 'd')).toBe(heights.map((y) => `M0 ${y}H${PAGE_WIDTH}`).join(''))
    expect(attribute(rules ?? '', 'stroke')).toBe(pageShades('dark').grid)
    expect(attribute(rules ?? '', 'stroke-width')).toBe('1')
  })

  it('draws a dotted page as round dots 6 units across', () => {
    const [dots, ...others] = elements(pageSvg(ruled('dotted'), { pageColor: 'light' }), 'path')
    expect(others).toEqual([])
    expect(attribute(dots ?? '', 'd')?.startsWith('M50 50h0M')).toBe(true)
    expect(attribute(dots ?? '', 'd')?.match(/M\d+ \d+h0/g)).toHaveLength(ruling('dotted').dots.length)
    expect(attribute(dots ?? '', 'stroke')).toBe(pageShades('light').grid)
    expect(attribute(dots ?? '', 'stroke-width')).toBe('6')
    expect(attribute(dots ?? '', 'stroke-linecap')).toBe('round')
  })

  it('draws a Cornell page’s dividers twice as wide as its rules', () => {
    const [rules, dividers, ...others] = elements(pageSvg(ruled('cornell'), { pageColor: 'light' }), 'path')
    expect(others).toEqual([])
    expect(attribute(rules ?? '', 'stroke-width')).toBe('1')
    expect(attribute(dividers ?? '', 'stroke-width')).toBe('2')
    expect(attribute(dividers ?? '', 'd')).toBe('M0 300H2100M0 2400H2100M630 300V2400')
  })

  it('draws a blank page as its paper and its ink alone', () => {
    expect(elements(pageSvg(ruled('blank'), { pageColor: 'light' }), 'path')).toEqual([])
    expect(elements(pageSvg(ruled('blank', [pen]), { pageColor: 'light' }), 'path')).toHaveLength(1)
  })

  it.each(['grid', 'cornell', 'dotted'] as const)('leaves the ruling of a %s page out when asked to', (template) => {
    const svg = pageSvg(ruled(template, [pen]), { pageColor: 'light', ruled: false })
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
