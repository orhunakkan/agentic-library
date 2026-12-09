import { THEME_COLOR } from './manifest.ts'

export const ICON_LIME = '#B8F35C'

/** The icons are drawn on a 64-unit grid and scaled to each size. */
export const ICON_GRID = 64

/** The corner radius of the tile behind the F wherever no platform masks it: the tab icon and the in-app logo. */
export const TILE_RADIUS = 14

export type IconShape =
  | { kind: 'rect'; x: number; y: number; width: number; height: number; rx: number; fill: string }
  | { kind: 'path'; d: string; fill: string; fillOpacity?: number }

/**
 * The Folded F: a navy F whose top arm ends in a folded page corner, a lighter olive where lime shows through. The
 * stem's rounded corners cover the arm's square end, and every point stays inside the maskable safe zone. Kept as
 * shapes so the in-app logo can draw it as React elements and the images as SVG text.
 */
export const FOLDED_F: readonly IconShape[] = [
  { kind: 'rect', x: 20, y: 14, width: 9.5, height: 37, rx: 2.5, fill: THEME_COLOR },
  { kind: 'path', d: 'M24 14H37L45 22V23.5H24Z', fill: THEME_COLOR },
  { kind: 'path', d: 'M37 14V22H45Z', fill: ICON_LIME, fillOpacity: 0.4 },
  { kind: 'rect', x: 20, y: 30, width: 18, height: 9, rx: 2.5, fill: THEME_COLOR },
]

const shapeSvg = (shape: IconShape) =>
  shape.kind === 'rect'
    ? `<rect x="${shape.x}" y="${shape.y}" width="${shape.width}" height="${shape.height}" rx="${shape.rx}" fill="${shape.fill}"/>`
    : `<path d="${shape.d}" fill="${shape.fill}"${shape.fillOpacity === undefined ? '' : ` fill-opacity="${shape.fillOpacity}"`}/>`

const FOLDED_F_SVG = FOLDED_F.map(shapeSvg).join('')

/** The F on its rounded lime tile, in grid units. */
const TILE_AND_F = `<rect width="${ICON_GRID}" height="${ICON_GRID}" rx="${TILE_RADIUS}" fill="${ICON_LIME}"/>${FOLDED_F_SVG}`

/** The PWA and Apple touch icon: full bleed, since each platform applies its own mask. */
export function appIconSvg(size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${ICON_GRID} ${ICON_GRID}"><rect width="${ICON_GRID}" height="${ICON_GRID}" fill="${ICON_LIME}"/>${FOLDED_F_SVG}</svg>`
}

/** The browser tab icon: the same F on a rounded tile, since a tab applies no mask. */
export function faviconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_GRID} ${ICON_GRID}"><title>Folio</title>${TILE_AND_F}</svg>`
}

/** The tab icon's tile and F as a square inside another SVG, such as the mark beside the wordmark on a share card. */
export function brandMarkSvg(box: { x: number; y: number; size: number }): string {
  return `<svg x="${box.x}" y="${box.y}" width="${box.size}" height="${box.size}" viewBox="0 0 ${ICON_GRID} ${ICON_GRID}">${TILE_AND_F}</svg>`
}
