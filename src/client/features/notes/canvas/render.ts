import type { NotePage, Stroke } from '~/shared/notes/format'
import { inDrawOrder, outlineCurves, outlineOf, strokeOutline, strokeRadius } from '~/shared/notes/outline'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_OPACITY, inkShade, type PageColor, pageShades } from '~/shared/notes/palette'
import { DOT_SIZE, type Ruling, ruling, templateOf } from '~/shared/notes/templates'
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
  | 'arc'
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

/** Draws one stroke in its shade for the page. A highlighter is translucent, so the ruling and the pen show through. */
export function drawStroke(context: PageContext, stroke: Stroke, pageColor: PageColor, complete = true): void {
  context.fillStyle = inkShade(stroke, pageColor)
  context.globalAlpha = stroke.tool === 'highlighter' ? HIGHLIGHTER_OPACITY[pageColor] : 1
  fillOutline(context, complete ? strokeOutline(stroke) : outlineOf(stroke, false))
  context.globalAlpha = 1
}

/**
 * The ruling's lines of one weight, the parts of them in `view` only: one canvas pixel wide at `scale` canvas pixels
 * per page unit, or two for `heavy`.
 */
function drawLines(context: PageContext, { lines }: Ruling, heavy: boolean, scale: number, view: Box): void {
  const shown = lines.filter(
    ({ x1, y1, x2, y2, heavy: isHeavy }) =>
      isHeavy === heavy && overlaps({ minX: x1, minY: y1, maxX: x2, maxY: y2 }, view, 0),
  )
  if (shown.length === 0) return
  context.lineWidth = (heavy ? 2 : 1) / scale
  /**
   * Half a canvas pixel aside, so a one-pixel line covers one row of pixels instead of blurring across two. A two-pixel
   * line covers two rows where it is.
   */
  const aside = heavy ? 0 : 0.5 / scale
  context.beginPath()
  for (const { x1, y1, x2, y2 } of shown) {
    const [dx, dy] = x1 === x2 ? [aside, 0] : [0, aside]
    context.moveTo(Math.max(x1, view.minX) + dx, Math.max(y1, view.minY) + dy)
    context.lineTo(Math.min(x2, view.maxX) + dx, Math.min(y2, view.maxY) + dy)
  }
  context.stroke()
}

/** The ruling's dots in `view`, each at least one canvas pixel across, so a thumbnail's show too. */
function drawDots(context: PageContext, { dots }: Ruling, scale: number, view: Box): void {
  const radius = Math.max(DOT_SIZE / 2, 0.5 / scale)
  const shown = dots.filter(({ x, y }) => overlaps({ minX: x, minY: y, maxX: x, maxY: y }, view, radius))
  if (shown.length === 0) return
  context.beginPath()
  for (const { x, y } of shown) {
    context.moveTo(x + radius, y)
    context.arc(x, y, radius, 0, 2 * Math.PI)
  }
  context.fill()
}

/** Draws what of a page's ruling is in `view`, in the page colour's grid shade. */
function drawRuling(context: PageContext, rules: Ruling, pageColor: PageColor, scale: number, view: Box): void {
  const { grid } = pageShades(pageColor)
  context.strokeStyle = grid
  context.fillStyle = grid
  drawLines(context, rules, false, scale, view)
  drawLines(context, rules, true, scale, view)
  drawDots(context, rules, scale, view)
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
 * Draws the part of a page the camera shows: the paper, its template's ruling, the highlighter strokes and then the pen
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
  drawRuling(context, ruling(templateOf(page)), pageColor, pixelsPerUnit, view)
  for (const stroke of inDrawOrder(page.strokes)) {
    if (overlaps(boxOf(stroke), view, strokeRadius(stroke))) drawStroke(context, stroke, pageColor)
  }
}
