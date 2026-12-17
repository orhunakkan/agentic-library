import { parse } from 'node-html-parser'
import { escapeAttribute } from '../import/render.ts'

export interface PageContext {
  /** Unique within the chapter file, for footnote ids: the page's 1-based number in its chapter. */
  page: number
  /** The chapter file a `data-chapter` link points to, or null when there is no such chapter. */
  chapterFile(place: number): string | null
  /** The picture file for `/account/books/<id>/images/<n>`, or null when the book has no such picture. */
  imageFile(n: number): string | null
}

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])
const STORED_IMAGE = /^\/account\/books\/[^/"]+\/images\/(\d+)$/
/** Characters XML can't hold that a page stored before `cleanText` stripped them may have. */
const NOT_XML = /[\ufffe\uffff]/g

/**
 * A named entity as XML reads it: one of XML's own five as it is, any other as the numbers of its characters, and
 * one HTML doesn't know as text. HTML decodes some names without their semicolon, as `&not` in `&notit;`, so a
 * decoding that leaves the rest of the name and the semicolon is no entity; `&semi;` alone decodes to just ";".
 */
function xmlEntity(name: string): string {
  if (XML_ENTITIES.has(name)) return `&${name};`
  const decoded = parse(`&${name};`).text
  if (!decoded || (decoded.length > 1 && decoded.endsWith(';'))) return `&amp;${name};`
  return [...decoded].map((char) => `&#${char.codePointAt(0)};`).join('')
}

/** A picture as XHTML, closed, at its file and without the reader's loading hints; empty when it has no file. */
function picture(attributes: string, context: PageContext): string {
  const pairs = [...attributes.matchAll(/([a-z][a-z-]*)="([^"]*)"/g)]
    .map(([, name, value]) => [name ?? '', value ?? ''] as const)
    .filter(([name]) => name !== 'loading' && name !== 'decoding')
  const n = STORED_IMAGE.exec(pairs.find(([name]) => name === 'src')?.[1] ?? '')?.[1]
  const file = n ? context.imageFile(Number(n)) : null
  if (!file) return ''
  const written = pairs.map(([name, value]) => `${name}="${name === 'src' ? escapeAttribute(file) : value}"`)
  return `<img ${written.join(' ')}/>`
}

/**
 * One stored page as the body of an EPUB 3 chapter file, and whether it holds maths. Only the renderer writes
 * stored pages (`renderBlocks` and `paginate`), so this rewrites its few shapes as strings:
 *
 * - readings lose their mark, as XML has no attribute without a value;
 * - line breaks and pictures are closed; a picture loses the link to itself, and with no file, itself;
 * - a chapter link points at its chapter's file, or becomes a span;
 * - note markers and the page's list of notes become EPUB 3 note references and footnotes, with ids by page;
 * - maths is put in the MathML namespace, without its TeX;
 * - headings move up a level, under the chapter file's `<h1>`, so `readEpub` reads them back at their own level.
 */
export function pageToXhtml(html: string, context: PageContext): { body: string; math: boolean } {
  const { page } = context
  let math = false
  const body = html
    .replace(NOT_XML, '')
    .replace(/&([A-Za-z][A-Za-z0-9]*);/g, (_, name: string) => xmlEntity(name))
    .replace(/<a href="[^"]*"(?: aria-label="[^"]*")?>(<img\b[^>]*>)<\/a>/g, '$1')
    .replace(/<img\b([^>]*?)\/?>/g, (_, attributes: string) => picture(attributes, context))
    .replace(/<figure><\/figure>/g, '')
    .replace(/<br\s*\/?>/g, '<br/>')
    .replace(/<rt data-highlight-skip>/g, '<rt>')
    .replace(/<a data-chapter="(\d+)">([\s\S]*?)<\/a>/g, (_, place: string, inner: string) => {
      const file = context.chapterFile(Number(place))
      return file ? `<a href="${escapeAttribute(file)}">${inner}</a>` : `<span>${inner}</span>`
    })
    .replace(/<button type="button" data-note(?:="(\d+)")?[^>]*>([^<]*)<\/button>/g, (_, n?: string, mark = '') =>
      n
        ? `<a epub:type="noteref" role="doc-noteref" href="#note-${page}-${n}" id="ref-${page}-${n}">${mark}</a>`
        : mark,
    )
    .replace(/<aside class="notes"[^>]*><ol>([\s\S]*?)<\/ol><\/aside>/g, (_, items: string) =>
      items.replace(
        /<li data-note-body="(\d+)"[^>]*>([\s\S]*?)<\/li>/g,
        (_item, n: string, note: string) =>
          `<aside epub:type="footnote" role="doc-footnote" id="note-${page}-${n}">${note}</aside>`,
      ),
    )
    .replace(/<math\b([^>]*)>/g, (_, attributes: string) => {
      math = true
      return `<math xmlns="${MATHML_NS}"${attributes.replace(/ data-tex="[^"]*"/, '')}>`
    })
    .replace(/<(\/?)h([34])>/g, (_, close: string, level: string) => `<${close}h${Number(level) - 1}>`)
  return { body, math }
}
