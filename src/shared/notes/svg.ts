import type { NotePage, Stroke } from './format.ts'
import { inDrawOrder, outlineCurves, strokeOutline } from './outline.ts'
import { GRID_SPACING, PAGE_HEIGHT, PAGE_WIDTH } from './page.ts'
import { HIGHLIGHTER_OPACITY, inkShade, type PageColor, pageShades } from './palette.ts'

/** A number for a drawing, to one decimal place: a tenth of a page unit is 0.01 mm. */
const num = (value: number): string => String(Math.round(value * 10) / 10)

/** The grid as one path: a line down the page every 5 mm across it, then one across the page every 5 mm down it. */
function gridPath(): string {
  let d = ''
  for (let x = GRID_SPACING; x < PAGE_WIDTH; x += GRID_SPACING) d += `M${x} 0V${PAGE_HEIGHT}`
  for (let y = GRID_SPACING; y < PAGE_HEIGHT; y += GRID_SPACING) d += `M0 ${y}H${PAGE_WIDTH}`
  return d
}

/** A stroke's outline as path data, smoothed as the canvas draws it and closed. */
function strokePath(stroke: Stroke): string {
  const { start, curves } = outlineCurves(strokeOutline(stroke))
  let d = `M${num(start[0])} ${num(start[1])}`
  for (const [controlX, controlY, x, y] of curves) d += `Q${num(controlX)} ${num(controlY)} ${num(x)} ${num(y)}`
  return `${d}Z`
}

/**
 * A note page as an SVG drawing that prints at A4: the paper, the 5 mm grid unless `grid` is false, the highlighter
 * strokes and then the pen, each filled in its shade for the page colour, as the editor draws them. It holds only
 * shapes, with no text, scripts, styles or outside references, so it is safe to open anywhere.
 */
export function pageSvg(page: NotePage, { pageColor, grid = true }: { pageColor: PageColor; grid?: boolean }): string {
  const shades = pageShades(pageColor)
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}">`,
    `<rect width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" fill="${shades.paper}"/>`,
  ]
  if (grid) parts.push(`<path d="${gridPath()}" fill="none" stroke="${shades.grid}" stroke-width="1"/>`)
  for (const stroke of inDrawOrder(page.strokes)) {
    const opacity = stroke.tool === 'highlighter' ? ` fill-opacity="${HIGHLIGHTER_OPACITY[pageColor]}"` : ''
    parts.push(`<path d="${strokePath(stroke)}" fill="${inkShade(stroke, pageColor)}"${opacity}/>`)
  }
  parts.push('</svg>')
  return parts.join('')
}
