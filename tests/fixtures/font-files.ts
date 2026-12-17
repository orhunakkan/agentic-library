/** The start of a TrueType file with these tables, which is all `readFontFile` reads; `body` tells one from another. */
export function fontBytes(tables: string[], body = 0): Uint8Array<ArrayBuffer> {
  const header = [0, 1, 0, 0, 0, tables.length, 0, 0, 0, 0, 0, 0]
  const entries = tables.flatMap((tag) => [...new TextEncoder().encode(tag), ...Array<number>(12).fill(0)])
  return new Uint8Array([...header, ...entries, body])
}

export const VARIABLE_FONT = ['cmap', 'fvar', 'glyf']
export const STATIC_FONT = ['cmap', 'glyf']

/** The last byte of a file the stand-in browser can't use, though its table directory reads well. */
export const UNUSABLE = 255

/**
 * A stand-in for the browser's `FontFace`, made from a file's bytes: it loads unless the file is marked `UNUSABLE`, as
 * a browser refuses one whose tables are damaged. Its family reads back in quotes, as Chromium's does.
 */
export class FakeFontFace {
  readonly family: string
  readonly weight: string
  readonly style: string
  /** The file's last byte, which says which file it was made from. */
  readonly body: number | undefined
  constructor(family: string, source: ArrayBuffer, descriptors: FontFaceDescriptors = {}) {
    this.family = `"${family}"`
    this.weight = descriptors.weight ?? 'normal'
    this.style = descriptors.style ?? 'normal'
    this.body = new Uint8Array(source).at(-1)
  }
  async load(): Promise<this> {
    if (this.body === UNUSABLE) throw new DOMException('Invalid font data in ArrayBuffer.', 'SyntaxError')
    return this
  }
}

/** What a set of stand-in faces holds, in order, for a test to compare. */
export const facesIn = (fonts: Iterable<FakeFontFace>) =>
  [...fonts].map(({ family, weight, style, body }) => ({ family, weight, style, body }))
