import '@tanstack/react-start/server-only'
import { Resvg } from '@resvg/resvg-js'
import type { NotePage } from '~/shared/notes/format'
import { pageSvg } from '~/shared/notes/svg'

/**
 * How tall a page is drawn for a model to read, in pixels: an A4 page this tall is 1,109 × 1,568, inside what Claude
 * and GPT read without shrinking.
 */
export const PAGE_IMAGE_HEIGHT = 1568

/**
 * A note page as a PNG for a model to read: dark ink on a plain light page, without its ruling, whatever colour
 * the reader writes on. The drawing holds no text, so no fonts are loaded.
 */
export function pageImage(page: NotePage): Uint8Array {
  const svg = pageSvg(page, { pageColor: 'light', ruled: false })
  return new Resvg(svg, { fitTo: { mode: 'height', value: PAGE_IMAGE_HEIGHT }, font: { loadSystemFonts: false } })
    .render()
    .asPng()
}
