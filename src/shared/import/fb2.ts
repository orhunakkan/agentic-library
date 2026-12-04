import { type HTMLElement, type Node, NodeType, TextNode } from 'node-html-parser'
import type { DraftBook, Run, SourceCover } from './blocks.ts'
import { cleanDescription, yearFrom } from './details.ts'
import { chaptersOf, languageTag, titleFromFileName } from './detect.ts'
import { capped } from './epub.ts'
import { type HtmlItem, noteParagraphs, parseHtml, walkHtml } from './html.ts'
import { sniffImage } from './image.ts'
import { normalizeIsbn } from './isbn.ts'
import { MB, PUBLISHER_MAX } from './limits.ts'
import { PicturePool, pictureSources, type ReadEntry } from './pictures.ts'
import { escapeAttribute, escapeHtml } from './render.ts'
import { parseSeriesNumber, seriesNameFrom } from './series.ts'
import { decodeDeclared } from './text.ts'
import { openZip, type ZipOptions } from './zip.ts'

export class Fb2Error extends Error {
  name = 'Fb2Error'
}

/** The encoding an XML declaration names; FictionBook from Russian-language libraries is often `windows-1251`. */
const DECLARATION = /<\?xml\b[^>]*?\bencoding\s*=\s*["']([\w.:-]+)["']/i
const MAX_FB2_COVER_BYTES = 10 * MB

const tagOf = (node: Node) =>
  node.nodeType === NodeType.ELEMENT_NODE ? ((node as HTMLElement).rawTagName ?? '').toLowerCase() : ''
const elements = (el: HTMLElement, tag: string) => el.childNodes.filter((c) => tagOf(c) === tag) as HTMLElement[]
const tidy = (text: string | null | undefined) => text?.replace(/\s+/g, ' ').trim() || null

/** An element's link, from an `href` in any namespace: FictionBook writes `l:href`, and some tools `xlink:href`. */
function hrefOf(el: HTMLElement): string {
  for (const [name, value] of Object.entries(el.attributes)) if (/(^|:)href$/i.test(name)) return value.trim()
  return ''
}

/** A link inside the file, `#id`, as its id; anything else as it is. */
const targetOf = (href: string) => (href.startsWith('#') ? href.slice(1) : href)

const INLINE_TAGS = new Map([
  ['emphasis', 'em'],
  ['strong', 'strong'],
  ['sub', 'sub'],
  ['sup', 'sup'],
  ['code', 'code'],
])

function imageHtml(el: HTMLElement): string {
  const src = targetOf(hrefOf(el))
  if (!src) return ''
  return `<img src="${escapeAttribute(src)}" alt="${escapeAttribute(el.getAttribute('alt') ?? '')}" title="${escapeAttribute(el.getAttribute('title') ?? '')}">`
}

/** A FictionBook inline element as HTML. A link typed as a note is marked as a note reference, as EPUB marks one. */
function inline(node: Node): string {
  if (node instanceof TextNode) return escapeHtml(node.text)
  if (node.nodeType !== NodeType.ELEMENT_NODE) return ''
  const el = node as HTMLElement
  const tag = tagOf(el)
  const inner = el.childNodes.map(inline).join('')
  const html = INLINE_TAGS.get(tag)
  if (html) return `<${html}>${inner}</${html}>`
  if (tag === 'a') {
    const note = el.getAttribute('type') === 'note' ? ' epub:type="noteref"' : ''
    return `<a href="${escapeAttribute(hrefOf(el))}"${note}>${inner}</a>`
  }
  if (tag === 'image') return imageHtml(el)
  return inner
}

/** A title's paragraphs, joined into one line of inline HTML. */
function titleHtml(title: HTMLElement): string {
  const paragraphs = elements(title, 'p')
  return (paragraphs.length ? paragraphs : [title]).map((p) => p.childNodes.map(inline).join('').trim()).join(' ')
}

const boldLine = (html: string) => (html ? `<p><strong>${html}</strong></p>` : '')

/** A poem: its titles in bold, and each stanza one paragraph with a line break after each line. */
function poemHtml(poem: HTMLElement, depth: number): string {
  return poem.childNodes
    .map((child) => {
      const tag = tagOf(child)
      const el = child as HTMLElement
      if (tag === 'title') return boldLine(titleHtml(el))
      if (tag !== 'stanza') return blockHtml(child, depth)
      const head = el.childNodes.map((c) => {
        const part = tagOf(c)
        return part === 'title' || part === 'subtitle' ? boldLine(titleHtml(c as HTMLElement)) : ''
      })
      const lines = elements(el, 'v').map((v) => `${v.childNodes.map(inline).join('').trim()}<br>`)
      return `${head.join('')}<p>${lines.join('')}</p>`
    })
    .join('')
}

function tableHtml(table: HTMLElement): string {
  const rows = elements(table, 'tr').map((row) => {
    const cells = row.childNodes.flatMap((cell) => {
      const tag = tagOf(cell)
      return tag === 'th' || tag === 'td'
        ? [`<${tag}>${(cell as HTMLElement).childNodes.map(inline).join('')}</${tag}>`]
        : []
    })
    return `<tr>${cells.join('')}</tr>`
  })
  return `<table>${rows.join('')}</table>`
}

/**
 * A FictionBook block as HTML. A section's title is a heading of its depth, `h1` for a top-level section; a subtitle is
 * an `h4`; an epigraph or a citation a blockquote; and an empty line nothing. A title outside a section, such as the
 * book's own title at the top of its body, is left out, as the book's title is shown already.
 */
function blockHtml(node: Node, depth: number): string {
  if (node.nodeType !== NodeType.ELEMENT_NODE) return ''
  const el = node as HTMLElement
  const children = () => el.childNodes.map((c) => blockHtml(c, depth)).join('')
  switch (tagOf(el)) {
    case 'section': {
      const title = elements(el, 'title')[0]
      const heading = title ? titleHtml(title) : ''
      const level = Math.min(depth + 1, 6)
      const inner = el.childNodes.map((c) => blockHtml(c, depth + 1)).join('')
      return `${heading ? `<h${level}>${heading}</h${level}>` : ''}${inner}`
    }
    case 'p':
    case 'text-author':
    case 'date':
      return `<p>${el.childNodes.map(inline).join('')}</p>`
    case 'subtitle':
      return `<h4>${el.childNodes.map(inline).join('')}</h4>`
    case 'epigraph':
    case 'cite':
      return `<blockquote>${children()}</blockquote>`
    case 'poem':
      return poemHtml(el, depth)
    case 'table':
      return tableHtml(el)
    case 'image':
      return imageHtml(el)
    case 'title':
    case 'empty-line':
      return ''
    default:
      return children()
  }
}

/** The text of each `<binary>`, base64 decoded, by its id. A binary that isn't base64 is kept empty, as unreadable. */
function binariesOf(root: HTMLElement): Map<string, Uint8Array> {
  const binaries = new Map<string, Uint8Array>()
  for (const binary of root.querySelectorAll('binary')) {
    const id = binary.getAttribute('id')
    if (!id) continue
    let bytes: Uint8Array
    try {
      bytes = Uint8Array.from(atob(binary.text.replace(/\s+/g, '')), (char) => char.charCodeAt(0))
    } catch {
      bytes = new Uint8Array()
    }
    binaries.set(id, bytes)
  }
  return binaries
}

/** The notes of the bodies after the main one, such as `<body name="notes">`, by their section's id. */
function notesOf(bodies: readonly HTMLElement[]): (href: string) => Run[][] | null {
  const sections = new Map<string, HTMLElement>()
  for (const body of bodies)
    for (const section of body.querySelectorAll('section')) {
      const id = section.getAttribute('id')
      if (id && !sections.has(id)) sections.set(id, section)
    }
  const read = new Map<string, Run[][]>()
  return (href) => {
    const id = targetOf(href)
    const section = href.startsWith('#') ? sections.get(id) : undefined
    if (!section) return null
    let body = read.get(id)
    if (!body) {
      const html = section.childNodes.map((c) => (tagOf(c) === 'title' ? '' : blockHtml(c, 0))).join('')
      body = capped(noteParagraphs(parseHtml(`<div>${html}</div>`)))
      read.set(id, body)
    }
    return body.length ? body : null
  }
}

function authorName(author: HTMLElement): string {
  const part = (tag: string) => tidy(elements(author, tag)[0]?.text)
  const names = [part('first-name'), part('middle-name'), part('last-name')].filter(Boolean)
  return names.length ? names.join(' ') : (part('nickname') ?? '')
}

function coverOf(titleInfo: HTMLElement | null, binaries: ReadonlyMap<string, Uint8Array>): SourceCover | null {
  const image = titleInfo?.querySelector('coverpage image')
  const bytes = image ? binaries.get(targetOf(hrefOf(image))) : undefined
  if (!bytes || bytes.length > MAX_FB2_COVER_BYTES) return null
  const info = sniffImage(bytes)
  return info ? { bytes, info, from: 'fb2' } : null
}

const isHidden = (path: string) => path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX')

/** The FictionBook text: the file's own, or that of the first `.fb2` in a `.fb2.zip`, told apart by the ZIP's bytes. */
async function fb2Bytes(bytes: Uint8Array, zipOptions?: ZipOptions): Promise<Uint8Array> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return bytes
  const entry = [...openZip(bytes, zipOptions).values()].find((e) => /\.fb2$/i.test(e.name) && !isHidden(e.name))
  if (!entry) throw new Fb2Error('The ZIP has no .fb2 file')
  return entry.read()
}

export async function readFb2(
  bytes: Uint8Array,
  fileName: string,
  options: { zip?: ZipOptions } = {},
): Promise<DraftBook> {
  /** An HTML parser reads a `<style>` as raw text, but FictionBook's `<style name>` is inline markup like any other. */
  const xml = decodeDeclared(await fb2Bytes(bytes, options.zip), DECLARATION).replace(
    /<(\/?)style(?=[\s/>])/gi,
    '<$1x-style',
  )
  const root = parseHtml(xml)
  const bodies = root.querySelectorAll('body')
  const main = bodies.find((b) => !b.getAttribute('name'))
  if (!main) throw new Fb2Error('missing <body>')
  const binaries = binariesOf(root)

  const html = parseHtml(main.childNodes.map((c) => blockHtml(c, 0)).join(''))
  const pool = new PicturePool()
  const entry: ReadEntry = async (path) => {
    const data = binaries.get(path)
    return data ? { size: data.length, read: async () => data } : null
  }
  await pool.load(pictureSources(html), '', entry)
  const items: HtmlItem[] = []
  const notes = notesOf(bodies.filter((b) => b !== main))
  walkHtml(html, items, { pictures: pool.lookup(''), titleAsCaption: true, notes })

  const description = root.querySelector('description')
  const titleInfo = description?.querySelector('title-info') ?? null
  const publishInfo = description?.querySelector('publish-info') ?? null
  const info = (el: HTMLElement | null, tag: string) => (el ? tidy(elements(el, tag)[0]?.text) : null)
  const annotation = titleInfo ? elements(titleInfo, 'annotation')[0] : undefined
  const sequence = titleInfo ? elements(titleInfo, 'sequence')[0] : undefined
  const series = seriesNameFrom(sequence?.getAttribute('name'))
  const sequenceNumber = sequence?.getAttribute('number')
  const isbn = info(publishInfo, 'isbn')

  const title = info(titleInfo, 'book-title') ?? titleFromFileName(fileName)
  const authors = titleInfo ? elements(titleInfo, 'author').map(authorName).filter(Boolean) : []
  return {
    title,
    author: authors.join(', '),
    language: languageTag(info(titleInfo, 'lang')) ?? 'en',
    details: {
      description: cleanDescription(annotation?.childNodes.map((c) => blockHtml(c, 0)).join('')),
      isbn: isbn ? normalizeIsbn(isbn) : null,
      publisher: info(publishInfo, 'publisher')?.slice(0, PUBLISHER_MAX) ?? null,
      publishedYear: yearFrom(info(publishInfo, 'year')),
      series,
      seriesNumber: series && sequenceNumber ? parseSeriesNumber(sequenceNumber) : null,
    },
    cover: coverOf(titleInfo, binaries),
    chapters: chaptersOf(items, title).chapters,
    pictures: pool.pictures,
  }
}
