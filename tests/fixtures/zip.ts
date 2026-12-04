import { crc32, deflateRawSync } from 'node:zlib'

export interface ZipInput {
  name: string
  data: string | Uint8Array
  store?: boolean
}

export function makeZip(files: readonly ZipInput[]): Uint8Array {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const data = typeof file.data === 'string' ? Buffer.from(file.data, 'utf8') : Buffer.from(file.data)
    const body = file.store ? data : deflateRawSync(data)
    const name = Buffer.from(file.name, 'utf8')
    const crc = crc32(data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0800, 6)
    header.writeUInt16LE(file.store ? 0 : 8, 8)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(body.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(name.length, 26)
    local.push(header, name, body)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(file.store ? 0 : 8, 10)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, name)
    offset += header.length + name.length + body.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...local, directory, end]))
}

export interface EpubCover {
  name: string
  data: Uint8Array | string
  mediaType?: string
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function makeEpub({
  title = 'A Test Book',
  author = 'Ada Tester',
  language = 'en',
  files,
  cover,
  legacyCover,
  coverPath,
  description,
  isbn,
  identifiers = [],
  publisher,
  date,
  meta: extraMeta = '',
  assets = [],
}: {
  title?: string
  author?: string
  language?: string
  files: { name: string; body: string }[]
  cover?: EpubCover
  legacyCover?: EpubCover
  coverPath?: string
  description?: string
  isbn?: string
  identifiers?: string[]
  publisher?: string
  date?: string
  /** More OPF metadata, written as given after the rest, such as a series in either EPUB 3's or Calibre's form. */
  meta?: string
  assets?: { name: string; data: Uint8Array | string }[]
}): Uint8Array {
  const manifest = files.map((f, i) => `<item id="c${i}" href="${f.name}" media-type="application/xhtml+xml"/>`)
  const images: EpubCover[] = []
  const meta: string[] = []
  if (cover) {
    manifest.push(
      `<item id="cover-new" href="${cover.name}" media-type="${cover.mediaType ?? 'image/jpeg'}" properties="cover-image"/>`,
    )
    images.push(cover)
  }
  if (legacyCover) {
    manifest.push(
      `<item id="cover-old" href="${legacyCover.name}" media-type="${legacyCover.mediaType ?? 'image/jpeg'}"/>`,
    )
    meta.push('<meta name="cover" content="cover-old"/>')
    images.push(legacyCover)
  }
  if (coverPath)
    manifest.push(`<item id="cover-gone" href="${coverPath}" media-type="image/jpeg" properties="cover-image"/>`)
  const dc = [
    ...identifiers.map((id) => `<dc:identifier>${escapeXml(id)}</dc:identifier>`),
    isbn ? `<dc:identifier opf:scheme="ISBN">${escapeXml(isbn)}</dc:identifier>` : '',
    description ? `<dc:description>${escapeXml(description)}</dc:description>` : '',
    publisher ? `<dc:publisher>${escapeXml(publisher)}</dc:publisher>` : '',
    date ? `<dc:date>${escapeXml(date)}</dc:date>` : '',
  ].join('')
  const spine = files.map((_, i) => `<itemref idref="c${i}"/>`)
  return makeZip([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    {
      name: 'META-INF/container.xml',
      data: '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    },
    {
      name: 'OEBPS/content.opf',
      data: `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>${language}</dc:language>${dc}${meta.join('')}${extraMeta}</metadata><manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`,
    },
    ...files.map((f) => ({
      name: `OEBPS/${f.name}`,
      data: `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${f.body}</body></html>`,
    })),
    ...images.map((image) => ({ name: `OEBPS/${image.name}`, data: image.data })),
    ...assets.map((asset) => ({ name: `OEBPS/${asset.name}`, data: asset.data })),
  ])
}

export function words(count: number, word = 'lorem'): string {
  return Array.from({ length: count }, () => word).join(' ')
}

/** A paragraph of a Word document: a heading, text in runs that may be bold or italic, or a picture. */
export type DocxParagraph =
  | { heading: string; level?: number }
  | { runs: (string | { text: string; bold?: boolean; italic?: boolean })[] }
  | { image: Uint8Array; alt?: string }

const W_NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(' ')
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

/**
 * A Word document as Word writes one, cut to what the importer reads: its paragraphs in `word/document.xml`, with
 * headings by Word's style ids, pictures in `word/media/` and its details in `docProps/core.xml`. Without `core`,
 * the document has no `core.xml` at all.
 */
export function makeDocx({
  core,
  paragraphs,
}: {
  core?: { title?: string; author?: string; language?: string; description?: string }
  paragraphs: DocxParagraph[]
}): Uint8Array {
  const media: Uint8Array[] = []
  const body = paragraphs.map((paragraph) => {
    if ('heading' in paragraph)
      return `<w:p><w:pPr><w:pStyle w:val="Heading${paragraph.level ?? 1}"/></w:pPr><w:r><w:t>${escapeXml(paragraph.heading)}</w:t></w:r></w:p>`
    if ('image' in paragraph) {
      media.push(paragraph.image)
      const n = media.length
      return `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="${n}" name="Picture ${n}" descr="${escapeXml(paragraph.alt ?? '')}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rIdImage${n}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    }
    const runs = paragraph.runs.map((run) => {
      const { text, bold, italic } = typeof run === 'string' ? { text: run } : run
      const props = `${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}`
      return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
    })
    return `<w:p>${runs.join('')}</w:p>`
  })
  const coreXml =
    core &&
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">${(
      [
        ['title', core.title],
        ['creator', core.author],
        ['language', core.language],
        ['description', core.description],
      ] as const
    )
      .map(([name, value]) => (value ? `<dc:${name}>${escapeXml(value)}</dc:${name}>` : ''))
      .join('')}</cp:coreProperties>`
  return makeZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${coreXml ? '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' : ''}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="word/document.xml"/>${coreXml ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' : ''}</Relationships>`,
    },
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W_NS}><w:body>${body.join('')}</w:body></w:document>`,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${media.map((_, i) => `<Relationship Id="rIdImage${i + 1}" Type="${RELATIONSHIPS}/image" Target="media/image${i + 1}.png"/>`).join('')}</Relationships>`,
    },
    ...media.map((data, i) => ({ name: `word/media/image${i + 1}.png`, data })),
    ...(coreXml ? [{ name: 'docProps/core.xml', data: coreXml }] : []),
  ])
}
