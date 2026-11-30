import type { NotePage, Stroke } from '~/shared/notes/format'
import { GRID_SPACING, PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, type PageColor, pageShades } from '~/shared/notes/palette'
import { outlineOf, strokeOutline } from './outline.ts'

/** The parts of a canvas's 2D context that drawing a page uses. */
export type PageContext = Pick<
  CanvasRenderingContext2D,
  | 'fillStyle'
  | 'strokeStyle'
  | 'globalAlpha'
  | 'lineWidth'
  | 'setTransform'
  | 'fillRect'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'quadraticCurveTo'
  | 'closePath'
  | 'fill'
  | 'stroke'
>

export interface RenderOptions {
  pageColor: PageColor
  /** Canvas pixels per page unit: the page's size on screen times `devicePixelRatio`. */
  scale: number
}

/** Fills an outline polygon, smoothed through the midpoints of its sides. Every stroke has a point, so it has one. */
function fillOutline(context: PageContext, outline: readonly number[][]): void {
  const point = (index: number) => outline[index % outline.length] as number[]
  const first = point(0)
  context.beginPath()
  context.moveTo(first[0] as number, first[1] as number)
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = point(i) as [number, number]
    const [x1, y1] = point(i + 1) as [number, number]
    context.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2)
  }
  context.closePath()
  context.fill()
}

/** Draws one stroke in its shade for the page. A highlighter is translucent, so the grid and pen show through. */
export function drawStroke(context: PageContext, stroke: Stroke, pageColor: PageColor, complete = true): void {
  context.fillStyle = inkShade(stroke, pageColor)
  context.globalAlpha = stroke.tool === 'highlighter' ? HIGHLIGHTER_OPACITY[pageColor] : 1
  fillOutline(context, complete ? strokeOutline(stroke) : outlineOf(stroke, false))
  context.globalAlpha = 1
}

function drawGrid(context: PageContext, pageColor: PageColor, scale: number): void {
  context.strokeStyle = pageShades(pageColor).grid
  context.lineWidth = 1 / scale
  /** Half a canvas pixel, so a one-pixel line covers one row of pixels instead of blurring across two. */
  const half = 0.5 / scale
  context.beginPath()
  for (let x = GRID_SPACING; x < PAGE_WIDTH; x += GRID_SPACING) {
    context.moveTo(x + half, 0)
    context.lineTo(x + half, PAGE_HEIGHT)
  }
  for (let y = GRID_SPACING; y < PAGE_HEIGHT; y += GRID_SPACING) {
    context.moveTo(0, y + half)
    context.lineTo(PAGE_WIDTH, y + half)
  }
  context.stroke()
}

/**
 * Draws a whole page: the paper, the 5 mm grid, the highlighter strokes and then the pen strokes, so a highlighter
 * always sits under the pen. The editor and the list's thumbnails both draw with it, so a thumbnail matches its page.
 */
export function renderPage(context: PageContext, page: NotePage, { pageColor, scale }: RenderOptions): void {
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.fillStyle = pageShades(pageColor).paper
  context.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT)
  drawGrid(context, pageColor, scale)
  for (const stroke of page.strokes) if (stroke.tool === 'highlighter') drawStroke(context, stroke, pageColor)
  for (const stroke of page.strokes) if (stroke.tool === 'pen') drawStroke(context, stroke, pageColor)
}
