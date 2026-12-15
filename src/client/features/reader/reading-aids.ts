/** The reading ruler's clear band, in lines of the book's text. */
const RULER_LINES = 1.6

/**
 * The reading ruler's clear band, in viewport pixels, centred on `y` and kept inside the free band `view`, which it
 * fills when that is shorter than the band.
 */
export function rulerBand(
  y: number,
  lineHeight: number,
  view: { top: number; bottom: number },
): { top: number; bottom: number } {
  const height = Math.min(RULER_LINES * lineHeight, view.bottom - view.top)
  const top = Math.min(Math.max(y - height / 2, view.top), view.bottom - height)
  return { top, bottom: top + height }
}
