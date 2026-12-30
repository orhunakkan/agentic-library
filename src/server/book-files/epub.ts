import '@tanstack/react-start/server-only'
import { type PageContext, pageToXhtml } from '../../shared/book-files/xhtml.ts'
import type { TextDirection } from '../../shared/content/direction.ts'
import { escapeAttribute, escapeHtml } from '../../shared/import/render.ts'
import { writeZip, type ZipWriteEntry } from './zip-writer.ts'

export type EpubImageType = 'image/jpeg' | 'image/png'

export interface EpubImage {
  mediaType: EpubImageType
  bytes: Uint8Array
}

export interface EpubSource {
  id: string
  title: string
  author: string
  language: string
  /** The direction the book's text runs, as the reader shows it. */
  direction: TextDirection
  /** Set in vertical lines from right to left; its direction is then `ltr`, as the lines start at the top. */
  vertical: boolean
  description: string | null
  isbn: string | null
  publisher: string | null
  publishedYear: number | null
  /** The original address, for an article. */
  articleUrl: string | null
  chapters: readonly { title: string; pages: readonly string[] }[]
  images: ReadonlyMap<number, EpubImage>
  cover: EpubImage | null
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n'
const STYLE = `@namespace epub "http://www.idpf.org/2007/ops";
img { max-width: 100%; height: auto; }
figure { margin: 1em 0; text-align: center; }
figcaption { font-size: 0.9em; }
pre { white-space: pre-wrap; overflow-wrap: break-word; }
aside[epub|type~="footnote"], aside[role="doc-footnote"] { font-size: 0.85em; }
table { border-collapse: collapse; }
th, td { border: 1px solid currentColor; padding: 0.2em 0.4em; }
.cover { margin: 0; padding: 0; text-align: center; }
.cover img { max-height: 100vh; }
`
/** Added for a vertical book: upright lines from right to left, with what is kept whole horizontal, as in the reader. */
const VERTICAL_STYLE = `html { -epub-writing-mode: vertical-rl; writing-mode: vertical-rl; }
table, pre, figure, .cover { -epub-writing-mode: horizontal-tb; writing-mode: horizontal-tb; }
.cover { width: 100vw; }
`

const extension = (type: EpubImageType) => (type === 'image/png' ? 'png' : 'jpg')
/** Where a picture, or the cover, is kept in the EPUB, from its `OEBPS` folder. */
const imagePath = (name: number | 'cover', type: EpubImageType) => `images/${name}.${extension(type)}`
const chapterName = (place: number) => `chapter-${String(place).padStart(4, '0')}.xhtml`

/** An XHTML document of the book's language and direction, with the book's style sheet at `css`. */
function xhtmlDocument(source: EpubSource, title: string, css: string, body: string): string {
  const dir = source.direction === 'rtl' ? ' dir="rtl"' : ''
  const lang = escapeAttribute(source.language)
  return `${XML_DECLARATION}<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}"${dir}><head><title>${escapeHtml(title)}</title><link rel="stylesheet" type="text/css" href="${css}"/></head><body>${body}</body></html>`
}

interface ChapterFile {
  name: string
  title: string
  xhtml: string
  math: boolean
}

function packageDocument(
  source: EpubSource,
  chapters: readonly ChapterFile[],
  pictures: readonly [number, EpubImage][],
  modified: Date,
): string {
  const text = (tag: string, value: string | null, attributes = '') =>
    value ? `<${tag}${attributes}>${escapeHtml(value)}</${tag}>` : ''
  const metadata = [
    `<dc:identifier id="book-id">urn:uuid:${escapeHtml(source.id)}</dc:identifier>`,
    text('dc:identifier', source.isbn && `urn:isbn:${source.isbn}`, ' id="isbn"'),
    text('dc:title', source.title),
    text('dc:creator', source.author),
    text('dc:language', source.language),
    text('dc:description', source.description),
    text('dc:publisher', source.publisher),
    text('dc:date', source.publishedYear === null ? null : String(source.publishedYear).padStart(4, '0')),
    text('dc:source', source.articleUrl),
    `<meta property="dcterms:modified">${modified.toISOString().replace(/\.\d{3}Z$/, 'Z')}</meta>`,
    source.cover ? '<meta name="cover" content="cover-image"/>' : '',
  ]
  const item = (id: string, href: string, type: string, properties = '') =>
    `<item id="${id}" href="${href}" media-type="${type}"${properties ? ` properties="${properties}"` : ''}/>`
  const manifest = [
    item('nav', 'nav.xhtml', 'application/xhtml+xml', 'nav'),
    item('ncx', 'toc.ncx', 'application/x-dtbncx+xml'),
    item('css', 'style.css', 'text/css'),
    ...(source.cover
      ? [
          item('cover', 'cover.xhtml', 'application/xhtml+xml'),
          item('cover-image', imagePath('cover', source.cover.mediaType), source.cover.mediaType, 'cover-image'),
        ]
      : []),
    ...chapters.map((chapter) =>
      item(
        chapter.name.replace(/\.xhtml$/, ''),
        `text/${chapter.name}`,
        'application/xhtml+xml',
        chapter.math ? 'mathml' : '',
      ),
    ),
    ...pictures.map(([n, image]) => item(`image-${n}`, imagePath(n, image.mediaType), image.mediaType)),
  ]
  const spine = [
    ...(source.cover ? ['<itemref idref="cover"/>'] : []),
    ...chapters.map((chapter) => `<itemref idref="${chapter.name.replace(/\.xhtml$/, '')}"/>`),
  ]
  const progression = source.vertical || source.direction === 'rtl' ? ' page-progression-direction="rtl"' : ''
  return `${XML_DECLARATION}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${escapeAttribute(source.language)}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${metadata.join('')}</metadata><manifest>${manifest.join('')}</manifest><spine toc="ncx"${progression}>${spine.join('')}</spine></package>`
}

function navDocument(source: EpubSource, chapters: readonly ChapterFile[]): string {
  const items = chapters.map((c) => `<li><a href="text/${c.name}">${escapeHtml(c.title)}</a></li>`)
  return xhtmlDocument(
    source,
    'Contents',
    'style.css',
    `<nav epub:type="toc" role="doc-toc" id="toc"><h1>Contents</h1><ol>${items.join('')}</ol></nav>`,
  )
}

function ncxDocument(source: EpubSource, chapters: readonly ChapterFile[]): string {
  const points = chapters.map(
    (c, i) =>
      `<navPoint id="nav-${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeHtml(c.title)}</text></navLabel><content src="text/${c.name}"/></navPoint>`,
  )
  return `${XML_DECLARATION}<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${escapeAttribute(source.language)}"><head><meta name="dtb:uid" content="urn:uuid:${escapeAttribute(source.id)}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${escapeHtml(source.title)}</text></docTitle><navMap>${points.join('')}</navMap></ncx>`
}

function buildChapters(source: EpubSource): { chapters: ChapterFile[]; pictures: [number, EpubImage][] } {
  const used = new Map<number, EpubImage>()
  const chapterFile = (place: number) =>
    Number.isInteger(place) && place >= 1 && place <= source.chapters.length ? chapterName(place) : null
  const imageFile = (pictureNumber: number) => {
    const image = source.images.get(pictureNumber)
    if (!image) return null
    used.set(pictureNumber, image)
    return `../${imagePath(pictureNumber, image.mediaType)}`
  }
  const chapters = source.chapters.map((chapter, i): ChapterFile => {
    let math = false
    const bodies = chapter.pages.map((html, pageIndex) => {
      const context: PageContext = { page: pageIndex + 1, chapterFile, imageFile }
      const page = pageToXhtml(html, context)
      math ||= page.math
      return page.body
    })
    const body = `<h1>${escapeHtml(chapter.title)}</h1>${bodies.join('')}`
    return {
      name: chapterName(i + 1),
      title: chapter.title,
      xhtml: xhtmlDocument(source, chapter.title, '../style.css', body),
      math,
    }
  })
  return { chapters, pictures: [...used].sort(([a], [b]) => a - b) }
}

function coverEntries(source: EpubSource): ZipWriteEntry[] {
  const { cover } = source
  if (!cover) return []
  const coverFile = imagePath('cover', cover.mediaType)
  return [
    {
      name: 'OEBPS/cover.xhtml',
      data: xhtmlDocument(
        source,
        source.title,
        'style.css',
        `<div class="cover" epub:type="cover"><img src="${coverFile}" alt="${escapeAttribute(source.title)}"/></div>`,
      ),
    },
    { name: `OEBPS/${coverFile}`, data: cover.bytes, store: true },
  ]
}

/**
 * A book as an EPUB 3 file, from the pages Folio keeps: each chapter's pages joined into one XHTML file under its
 * title as `<h1>`, the pictures they use, the cover with a page of its own, and a table of contents for EPUB 3
 * (nav.xhtml) and EPUB 2 readers (toc.ncx). Built in memory: a book is at most about 40 MB.
 */
export function buildEpub(source: EpubSource, modified: Date): Uint8Array<ArrayBuffer> {
  const { chapters, pictures } = buildChapters(source)
  const entries: ZipWriteEntry[] = [
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    {
      name: 'META-INF/container.xml',
      data: `${XML_DECLARATION}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
    { name: 'OEBPS/content.opf', data: packageDocument(source, chapters, pictures, modified) },
    { name: 'OEBPS/nav.xhtml', data: navDocument(source, chapters) },
    { name: 'OEBPS/toc.ncx', data: ncxDocument(source, chapters) },
    { name: 'OEBPS/style.css', data: source.vertical ? STYLE + VERTICAL_STYLE : STYLE },
    ...coverEntries(source),
    ...chapters.map((chapter) => ({ name: `OEBPS/text/${chapter.name}`, data: chapter.xhtml })),
    ...pictures.map(([n, image]) => ({
      name: `OEBPS/${imagePath(n, image.mediaType)}`,
      data: image.bytes,
      store: true,
    })),
  ]
  return writeZip(entries, modified)
}
