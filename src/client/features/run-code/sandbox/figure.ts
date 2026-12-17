/**
 * The figures a book's Python may show, as the page takes them. The code in the sandbox can post any bytes it likes, so
 * the page reads the size from the picture itself, and takes only a PNG it can afford to hold and draw.
 * `worker-main.ts` keeps to the same limits, with its own copies of them, since it can import nothing.
 */

/** Figures in one run. */
export const MAX_FIGURES = 20
export const MAX_FIGURE_BYTES = 8_000_000
/** The bytes of all the figures of one run. */
export const MAX_ALL_FIGURE_BYTES = 32_000_000
/** Each way. matplotlib's own are at most 2,400. */
export const MAX_FIGURE_PIXELS = 4_000

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** The first chunk of every PNG: a length of 13, then its type, IHDR. */
const IHDR = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]
const OPENING = [...SIGNATURE, ...IHDR]
/** The opening, IHDR's 13 bytes and their checksum. */
const HEADER_BYTES = OPENING.length + 13 + 4

const isSide = (pixels: number) => pixels >= 1 && pixels <= MAX_FIGURE_PIXELS

/** Whether `value` is a PNG within the limits, in a buffer of its own: a small view would keep a huge one in memory. */
export function isFigurePng(value: unknown): value is Uint8Array<ArrayBuffer> {
  if (!(value instanceof Uint8Array) || !(value.buffer instanceof ArrayBuffer)) return false
  if (value.buffer.resizable || value.byteLength !== value.buffer.byteLength) return false
  if (value.byteLength < HEADER_BYTES || value.byteLength > MAX_FIGURE_BYTES) return false
  if (!OPENING.every((byte, i) => value[i] === byte)) return false
  const header = new DataView(value.buffer)
  return isSide(header.getUint32(OPENING.length)) && isSide(header.getUint32(OPENING.length + 4))
}
