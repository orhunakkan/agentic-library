/** What a font file says of itself: whether it is a variable font, or why the reader can't use it. */
export type FontFileRead = { variable: boolean } | { problem: 'not-a-font' | 'collection' }

const tagOf = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3))

/** The tables a WOFF2 directory names by number, not by tag, that matter here (WOFF2, section 4.1). */
const GLYF = 10
const LOCA = 11
const FVAR = 47
/** The number that says a table's tag follows. */
const TAGGED = 63

/** Whether a directory of fixed-size entries, each starting with its tag, has `fvar`. */
function listsFvar(view: DataView, start: number, count: number, entryBytes: number): boolean {
  let variable = false
  for (let i = 0; i < count; i++) {
    const at = start + i * entryBytes
    if (tagOf(view, at) === 'fvar') variable = true
    /** Throws when the entry is cut off. */
    view.getUint8(at + entryBytes - 1)
  }
  return variable
}

/** Whether a WOFF2 directory has `fvar`. Its entries are of any length, so each is read to find the next. */
function woff2ListsFvar(view: DataView, count: number): boolean {
  let at = 48
  /** Steps over a number kept in up to five bytes, seven bits in each, the last without its top bit. */
  const skipLength = () => {
    for (let i = 0; i < 5; i++) if (view.getUint8(at++) < 128) return
    throw new RangeError('A length that never ends')
  }
  let variable = false
  for (let i = 0; i < count; i++) {
    const flags = view.getUint8(at++)
    const table = flags & 63
    const version = flags >> 6
    if (table === FVAR) variable = true
    if (table === TAGGED) {
      if (tagOf(view, at) === 'fvar') variable = true
      at += 4
    }
    skipLength()
    /** A rewritten table has a second length. Outlines are rewritten unless it says 3, any other table unless 0. */
    const asItWas = table === GLYF || table === LOCA ? 3 : 0
    if (version !== asItWas) skipLength()
  }
  return variable
}

function readTables(view: DataView): FontFileRead {
  const signature = tagOf(view, 0)
  if (signature === 'ttcf') return { problem: 'collection' }
  if (signature === 'wOF2') {
    if (tagOf(view, 4) === 'ttcf') return { problem: 'collection' }
    const count = view.getUint16(12)
    if (count > 0) return { variable: woff2ListsFvar(view, count) }
  } else if (signature === 'wOFF') {
    const count = view.getUint16(12)
    if (count > 0) return { variable: listsFvar(view, 44, count, 20) }
  } else if (signature === '\0\x01\0\0' || signature === 'true' || signature === 'OTTO') {
    const count = view.getUint16(4)
    if (count > 0) return { variable: listsFvar(view, 12, count, 16) }
  }
  return { problem: 'not-a-font' }
}

/**
 * Reads the start of a TrueType, OpenType, WOFF or WOFF2 file, whose table directory is never compressed. A variable
 * font has an `fvar` table, and must be told to the browser as one, or every weight is drawn alike. Only the directory
 * is read: the browser is asked whether the rest is sound.
 */
export function readFontFile(bytes: Uint8Array): FontFileRead {
  try {
    return readTables(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  } catch {
    /** A DataView refuses to read past the end of the file, as one that is cut off makes it. */
    return { problem: 'not-a-font' }
  }
}

const MAX_NAME = 60

/** The name a font file goes by in the settings: the file's own, without its extension or anything unprintable. */
export function fontName(fileName: string): string {
  const printable = fileName.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '')
  const name = printable
    .replace(/\.[^.]+$/, '')
    .replaceAll('_', ' ')
    .trim()
  return [...(name || printable)].slice(0, MAX_NAME).join('')
}
