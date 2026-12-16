import '@tanstack/react-start/server-only'
import { encode } from 'uqr'

/** A QR code as an SVG path on a square `size` units wide, one unit to a module, with its clear border. */
export interface QrPath {
  size: number
  path: string
}

/** Draws `text` as a QR code: one rectangle for each run of dark modules in a row. */
export function qrPath(text: string): QrPath {
  const { data, size } = encode(text, { ecc: 'M', border: 4 })
  let path = ''
  for (const [y, row] of data.entries()) {
    let start = 0
    while (start < size) {
      if (!row[start]) {
        start++
        continue
      }
      let end = start
      while (row[end]) end++
      path += `M${start} ${y}h${end - start}v1h-${end - start}z`
      start = end
    }
  }
  return { size, path }
}
