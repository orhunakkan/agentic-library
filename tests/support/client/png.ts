/** The opening of a PNG `width` by `height` pixels, padded to `bytes` in all: enough for a check that reads its header. */
export function pngHeader(width: number, height: number, bytes = 33): Uint8Array<ArrayBuffer> {
  const png = new Uint8Array(bytes)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(png.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return png
}
