import type { NotePage, Stroke } from '~/shared/notes/format'
import { inDrawOrder, outlineCurves, outlineOf, strokeOutline, strokeRadius } from '~/shared/notes/outline'
import { GRID_SPACING, PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, type PageColor, pageShades } from '~/shared/notes/palette'
import { type Box, boxOf, overlaps } from './bounds'
import { type Camera, FIT, visibleBox } from './camera'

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
  /** Canvas pixels per page unit at the whole page: the page's size on screen times `devicePixelRatio`. */
  scale: number
  /** The part of the page the canvas shows: the whole page by default. */
  camera?: Camera
}

/** Fills an outline polygon, smoothed through the midpoints of its sides. Every stroke has a point, so it has one. */
function fillOutline(context: PageContext, outline: readonly number[][]): void {
  const { start, curves } = outlineCurves(outline)
  context.beginPath()
  context.moveTo(start[0], start[1])
  for (const [controlX, controlY, x, y] of curves) context.quadraticCurveTo(controlX, controlY, x, y)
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

/** The grid lines in `view`, drawn across it only, one canvas pixel wide at `scale` canvas pixels per page unit. */
function drawGrid(context: PageContext, pageColor: PageColor, scale: number, view: Box): void {
  context.strokeStyle = pageShades(pageColor).grid
  context.lineWidth = 1 / scale
  /** Half a canvas pixel, so a one-pixel line covers one row of pixels instead of blurring across two. */
  const half = 0.5 / scale
  const first = (min: number) => Math.max(GRID_SPACING, Math.ceil(min / GRID_SPACING) * GRID_SPACING)
  context.beginPath()
  for (let x = first(view.minX); x < PAGE_WIDTH && x <= view.maxX; x += GRID_SPACING) {
    context.moveTo(x + half, view.minY)
    context.lineTo(x + half, view.maxY)
  }
  for (let y = first(view.minY); y < PAGE_HEIGHT && y <= view.maxY; y += GRID_SPACING) {
    context.moveTo(view.minX, y + half)
    context.lineTo(view.maxX, y + half)
  }
  context.stroke()
}

/**
 * Sets the transform from page units to canvas pixels for the part of the page `camera` shows, and answers the canvas
 * pixels per page unit. The offset is taken from 0, so the whole page's is +0, never -0.
 */
export function setView(context: Pick<PageContext, 'setTransform'>, scale: number, camera: Camera): number {
  const pixelsPerUnit = scale * camera.zoom
  context.setTransform(pixelsPerUnit, 0, 0, pixelsPerUnit, 0 - camera.x * pixelsPerUnit, 0 - camera.y * pixelsPerUnit)
  return pixelsPerUnit
}

/**
 * Draws the part of a page the camera shows: the paper, the 5 mm grid, the highlighter strokes and then the pen
 * strokes, so a highlighter always sits under the pen. A stroke whose ink is out of view isn't drawn. The editor and the
 * list's thumbnails both draw with it, so a thumbnail matches its page.
 */
export function renderPage(
  context: PageContext,
  page: NotePage,
  { pageColor, scale, camera = FIT }: RenderOptions,
): void {
  const pixelsPerUnit = setView(context, scale, camera)
  context.fillStyle = pageShades(pageColor).paper
  context.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT)
  const view = visibleBox(camera)
  drawGrid(context, pageColor, pixelsPerUnit, view)
  for (const stroke of inDrawOrder(page.strokes)) {
    if (overlaps(boxOf(stroke), view, strokeRadius(stroke))) drawStroke(context, stroke, pageColor)
  }
}
