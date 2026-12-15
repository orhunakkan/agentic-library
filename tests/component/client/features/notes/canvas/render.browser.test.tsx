import { describe, expect, it } from 'vitest'
import { renderPage } from '~/client/features/notes/canvas/render'
import type { NotePage } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { inkShade, type PageColor, pageShades } from '~/shared/notes/palette'

/** One canvas pixel per page unit, so a page point and a pixel are the same place. */
function drawn(page: NotePage, pageColor: PageColor) {
  const canvas = document.createElement('canvas')
  canvas.width = PAGE_WIDTH
  canvas.height = PAGE_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No 2D context')
  renderPage(context, page, { pageColor, scale: 1 })
  return (x: number, y: number) => {
    const [red, green, blue] = context.getImageData(x, y, 1, 1).data
    return `#${[red, green, blue].map((channel) => (channel ?? 0).toString(16).padStart(2, '0')).join('')}`
  }
}

const CROSSING: NotePage = {
  version: 1,
  strokes: [
    { tool: 'pen', color: 'blue', width: 'bold', points: [500, 1000, 80, 500, 1200, 80] },
    { tool: 'highlighter', color: 'yellow', width: 'bold', points: [400, 1100, 50, 600, 1100, 50] },
  ],
}

describe('renderPage on a canvas', () => {
  it('draws the pen over the highlighter, even when the highlighter came later', () => {
    const pixel = drawn(CROSSING, 'light')
    expect(pixel(500, 1100)).toBe(inkShade({ tool: 'pen', color: 'blue' }, 'light'))
    const highlighted = pixel(420, 1110)
    expect(highlighted).not.toBe(pageShades('light').paper)
    expect(highlighted).not.toBe(inkShade({ tool: 'highlighter', color: 'yellow' }, 'light'))
  })

  it('draws grid lines every 50 page units and leaves the paper between them', () => {
    const pixel = drawn({ version: 1, strokes: [] }, 'light')
    const { paper, grid } = pageShades('light')
    expect(pixel(50, 25)).toBe(grid)
    expect(pixel(1050, 1337)).toBe(grid)
    expect(pixel(25, 1337)).toBe(paper)
    expect(pixel(75, 75)).toBe(paper)
    expect(pixel(10, 2950)).toBe(grid)
  })

  it('draws a lined page with rules across it only', () => {
    const pixel = drawn({ version: 1, strokes: [], template: 'lined' }, 'light')
    const { paper, grid } = pageShades('light')
    expect([pixel(25, 250), pixel(1337, 2890)]).toEqual([grid, grid])
    expect([pixel(50, 225), pixel(25, 200), pixel(25, 290)]).toEqual([paper, paper, paper])
  })

  it('draws a dot at each crossing of the grid, apart from each other', () => {
    const pixel = drawn({ version: 1, strokes: [], template: 'dotted' }, 'dark')
    const { paper, grid } = pageShades('dark')
    expect([pixel(50, 50), pixel(1051, 1499), pixel(2050, 2950)]).toEqual([grid, grid, grid])
    expect([pixel(75, 50), pixel(50, 75), pixel(75, 75)]).toEqual([paper, paper, paper])
  })

  it('draws a Cornell page’s dividers two pixels wide, and its rules one', () => {
    const pixel = drawn({ version: 1, strokes: [], template: 'cornell' }, 'light')
    const { paper, grid } = pageShades('light')
    expect([298, 299, 300, 301].map((y) => pixel(25, y))).toEqual([paper, grid, grid, paper])
    expect([628, 629, 630, 631].map((x) => pixel(x, 400))).toEqual([paper, grid, grid, paper])
    expect([379, 380, 381].map((y) => pixel(25, y))).toEqual([paper, grid, paper])
    expect([pixel(630, 200), pixel(630, 2500)]).toEqual([paper, paper])
  })

  it("draws the same page in the dark page's shades", () => {
    const pixel = drawn(CROSSING, 'dark')
    expect(pixel(500, 1100)).toBe(inkShade({ tool: 'pen', color: 'blue' }, 'dark'))
    expect(pixel(75, 75)).toBe(pageShades('dark').paper)
  })
})
