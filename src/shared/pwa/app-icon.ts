import { THEME_COLOR } from './manifest.ts'

export const ICON_LIME = '#B8F35C'

/** The icons are drawn on a 64-unit grid and scaled to each size. */
export const ICON_GRID = 64

/**
 * The Folded F: a navy F whose top arm ends in a folded page corner, a lighter olive where lime shows through. The
 * stem's rounded corners cover the arm's square end, and every point stays inside the maskable safe zone.
 */
const FOLDED_F = [
  `<rect x="20" y="14" width="9.5" height="37" rx="2.5" fill="${THEME_COLOR}"/>`,
  `<path d="M24 14H37L45 22V23.5H24Z" fill="${THEME_COLOR}"/>`,
  `<path d="M37 14V22H45Z" fill="${ICON_LIME}" fill-opacity="0.4"/>`,
  `<rect x="20" y="30" width="18" height="9" rx="2.5" fill="${THEME_COLOR}"/>`,
].join('')

/** The PWA and Apple touch icon: full bleed, since each platform applies its own mask. */
export function appIconSvg(size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${ICON_GRID} ${ICON_GRID}"><rect width="${ICON_GRID}" height="${ICON_GRID}" fill="${ICON_LIME}"/>${FOLDED_F}</svg>`
}

/** The browser tab icon: the same F on a rounded tile, since a tab applies no mask. */
export function faviconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_GRID} ${ICON_GRID}"><title>Folio</title><rect width="${ICON_GRID}" height="${ICON_GRID}" rx="14" fill="${ICON_LIME}"/>${FOLDED_F}</svg>`
}
