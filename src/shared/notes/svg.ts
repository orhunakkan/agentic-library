import type { NotePage, Stroke } from './format.ts'
import { inDrawOrder, outlineCurves, strokeOutline } from './outline.ts'
import { PAGE_HEIGHT, PAGE_WIDTH } from './page.ts'
import { HIGHLIGHTER_OPACITY, inkShade, type PageColor, pageShades } from './palette.ts'
import { DOT_SIZE, type Ruling, type RulingLine, ruling, templateOf } from './templates.ts'

/** A number for a drawing, to one decimal place: a tenth of a page unit is 0.01 mm. */
const roundUnit = (value: number): string => String(Math.round(value * 10) / 10)

const linePath = ({ x1, y1, x2, y2 }: RulingLine): string => `M${x1} ${y1}${x1 === x2 ? `V${y2}` : `H${x2}`}`

/** The ruling as at most three paths in `color`: its thin lines, its heavy ones, and its dots as round line ends. */
function rulingPaths({ lines, dots }: Ruling, color: string): string[] {
  const path = (d: string, width: number, rest = '') =>
    d && `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${rest}/>`
  const linesOf = (heavy: boolean) =>
    lines
      .filter((line) => line.heavy === heavy)
      .map(linePath)
      .join('')
  const dotted = dots.map(({ x, y }) => `M${x} ${y}h0`).join('')
  return [path(linesOf(false), 1), path(linesOf(true), 2), path(dotted, DOT_SIZE, ' stroke-linecap="round"')]
}

/** A stroke's outline as path data, smoothed as the canvas draws it and closed. */
function strokePath(stroke: Stroke): string {
  const { start, curves } = outlineCurves(strokeOutline(stroke))
  let path = `M${roundUnit(start[0])} ${roundUnit(start[1])}`
  for (const [controlX, controlY, x, y] of curves)
    path += `Q${roundUnit(controlX)} ${roundUnit(controlY)} ${roundUnit(x)} ${roundUnit(y)}`
  return `${path}Z`
}

/**
 * A note page as an SVG drawing that prints at A4: the paper, its template's ruling unless `ruled` is false, the
 * highlighter strokes and then the pen, each filled in its shade for the page colour, as the editor draws them. It holds
 * only shapes, with no text, scripts, styles or outside references, so it is safe to open anywhere.
 */
export function pageSvg(
  page: NotePage,
  { pageColor, ruled = true }: { pageColor: PageColor; ruled?: boolean },
): string {
  const shades = pageShades(pageColor)
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}">`,
    `<rect width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" fill="${shades.paper}"/>`,
  ]
  if (ruled) parts.push(...rulingPaths(ruling(templateOf(page)), shades.grid))
  for (const stroke of inDrawOrder(page.strokes)) {
    const opacity = stroke.tool === 'highlighter' ? ` fill-opacity="${HIGHLIGHTER_OPACITY[pageColor]}"` : ''
    parts.push(`<path d="${strokePath(stroke)}" fill="${inkShade(stroke, pageColor)}"${opacity}/>`)
  }
  parts.push('</svg>')
  return parts.join('')
}
