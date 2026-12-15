export interface MobiFile {
  title?: string
  author?: string
  isbn?: string
  /** Each section's body HTML, and its entry in the table of contents, if it has one. */
  sections: readonly { html: string; toc?: string }[]
  /** The first picture, which `<img recindex="00001">` shows. */
  picture?: Uint8Array
  cover?: Uint8Array
  /** Marks the text as encrypted, as a file locked with DRM is. The text itself stays readable. */
  encrypted?: boolean
}

const PAGE_BREAK = '<mbp:pagebreak/>'
const MOBI_HEADER_BYTES = 232
const NONE = 0xffffffff

const encode = (text: string) => new TextEncoder().encode(text)

function concat(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    joined.set(part, at)
    at += part.length
  }
  return joined
}

/** Big-endian bytes of the size given, with numbers and text written at the offsets named. */
function block(
  size: number,
  {
    u16 = {},
    u32 = {},
    text = {},
  }: { [kind in 'u16' | 'u32']?: Record<number, number> } & {
    text?: Record<number, string>
  },
): Uint8Array {
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  for (const [at, n] of Object.entries(u16)) view.setUint16(Number(at), n)
  for (const [at, n] of Object.entries(u32)) view.setUint32(Number(at), n)
  for (const [at, words] of Object.entries(text)) bytes.set(encode(words), Number(at))
  return bytes
}

/**
 * The text as one record a section. With entries for the table of contents, it ends with a contents page that links to
 * each section, and its `<guide>` points there, as kindlegen writes one. A `filepos` is a byte offset in the text,
 * always ten digits, so filling one in moves nothing.
 */
function textRecords(sections: MobiFile['sections']): Uint8Array[] {
  const filepos = (offset: number) => String(offset).padStart(10, '0')
  const hasContents = sections.some((section) => section.toc)
  const guide = (offset: number) =>
    hasContents ? `<guide><reference type="toc" title="Contents" filepos=${filepos(offset)} /></guide>` : ''
  const opening = (contentsAt: number) => `<html><head>${guide(contentsAt)}</head><body>`
  const bodies = sections.map(({ html }, i) => (i ? PAGE_BREAK + html : html))
  let length = opening(0).length
  const links = bodies.map((body, i) => {
    const start = length
    length += encode(body).length
    const label = sections[i]?.toc
    return label ? `<p><a filepos=${filepos(start)}>${label}</a></p>` : ''
  })
  const contents = hasContents ? `${PAGE_BREAK}<p>Contents</p>${links.join('')}` : ''
  return [opening(length) + (bodies[0] ?? ''), ...bodies.slice(1), `${contents}</body></html>`].map(encode)
}

/**
 * A MOBI 6 file, cut to what a reader needs: a PalmDB header, record 0 with the PalmDOC, MOBI and EXTH headers, the
 * text uncompressed, then the picture and the cover. It uses no Node API, as component tests make one in the browser.
 */
export function makeMobi(file: MobiFile): Uint8Array<ArrayBuffer> {
  const { title = 'Untitled', author, isbn, sections, picture, cover, encrypted } = file
  const text = textRecords(sections)
  const images = [picture, cover].filter((image) => image !== undefined)

  const field = (type: number, data: Uint8Array) => concat(block(8, { u32: { 0: type, 4: data.length + 8 } }), data)
  const fields = [
    ...(author ? [field(100, encode(author))] : []),
    ...(isbn ? [field(104, encode(isbn))] : []),
    /** The cover's place among the images, from 0. */
    ...(cover ? [field(201, block(4, { u32: { 0: images.length - 1 } }))] : []),
  ]
  const exthBody = concat(...fields)
  const exth = concat(block(12, { text: { 0: 'EXTH' }, u32: { 4: 12 + exthBody.length, 8: fields.length } }), exthBody)
  const name = encode(title)
  const header = block(16 + MOBI_HEADER_BYTES, {
    /** Compression (1, none), the count of text records, their size, and the encryption. */
    u16: { 0: 1, 8: text.length, 10: 4096, 12: encrypted ? 2 : 0 },
    text: { 16: 'MOBI' },
    u32: {
      4: text.reduce((n, record) => n + record.length, 0),
      20: MOBI_HEADER_BYTES,
      24: 2,
      /** UTF-8, then the file's id and its version, 6. */
      28: 65001,
      32: 1,
      36: 6,
      84: 16 + MOBI_HEADER_BYTES + exth.length,
      88: name.length,
      /** English, of no region. */
      92: 9,
      /** The first image's record, that the file has an EXTH header, and that it has no index. */
      108: 1 + text.length,
      128: 0x40,
      244: NONE,
    },
  })

  const records = [concat(header, exth, name), ...text, ...images]
  const starts: Record<number, number> = {}
  let length = 78 + records.length * 8 + 2
  const size = length
  for (const [i, record] of records.entries()) {
    starts[78 + i * 8] = length
    length += record.length
  }
  const database = block(size, { text: { 0: 'Test_Book', 60: 'BOOKMOBI' }, u16: { 76: records.length }, u32: starts })
  return concat(database, ...records)
}
