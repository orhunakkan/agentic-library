import { type HTMLElement, type Node, NodeType } from 'node-html-parser'
import type { TextDirection } from '../content/direction.ts'
import type { DraftBook, DraftChapter, SourceCover } from './blocks.ts'
import { cleanDescription, NO_DETAILS, oneLine, yearFrom } from './details.ts'
import { chaptersOf, detectChapterLevel, languageTag, singleChapter, titleFromFileName } from './detect.ts'
import { type HtmlItem, parseHtml, tagOf, walkHtml } from './html.ts'
import { sniffImage } from './image.ts'
import { normalizeIsbn } from './isbn.ts'
import { MB, PUBLISHER_MAX } from './limits.ts'
import { PicturePool, pictureSources, type ReadEntry } from './pictures.ts'

const MAX_MOBI_COVER_BYTES = 10 * MB

/** What the browser read of a MOBI or AZW3 file, before any of it is made into a book. */
export interface MobiParts {
  title: string | null
  authors: string[]
  language: string | null
  description: string | null
  publisher: string | null
  published: string | null
  isbn: string | null
  /** EXTH 527, 'rtl' or 'ltr' when the file says. */
  pageProgression: TextDirection | null
  /**
   * Each section in reading order: its HTML with pictures named `mobi/<n>`, and the label of the table-of-contents
   * entry that lands on it, if any.
   */
  sections: { html: string; tocTitle: string | null }[]
  pictures: ReadonlyMap<string, Uint8Array>
  cover: Uint8Array | null
}

/** Elements the walker reads, or leaves out, whole. */
const WHOLE = new Set(
  'h1 h2 h3 h4 h5 h6 p pre ul ol table blockquote figure hr nav script noscript style iframe object embed'.split(' '),
)
const CONTAINER = new Set('div section article main aside header footer center address dl dt dd'.split(' '))

/** Whether an element holds blocks, so its text can't all go in one paragraph. */
const holdsBlocks = (node: Node): boolean =>
  CONTAINER.has(tagOf(node)) || node.childNodes.some((child) => WHOLE.has(tagOf(child)) || holdsBlocks(child))

/**
 * An element's children as HTML, with each run of text outside any paragraph made into one. Mobipocket files often
 * write `<div>text</div>` or bare text, which the walker, reading only whole blocks, would leave out.
 */
function inParagraphs(parent: Node): string {
  let html = ''
  let run = ''
  let runHasText = false
  const endRun = () => {
    html += runHasText ? `<p>${run}</p>` : run
    run = ''
    runHasText = false
  }
  for (const child of parent.childNodes) {
    const whole = WHOLE.has(tagOf(child))
    if (whole || holdsBlocks(child)) {
      endRun()
      const { rawTagName, rawAttrs } = child as HTMLElement
      if (tagOf(child) === 'blockquote') html += quoted(child)
      else if (whole) html += child.toString()
      else html += `<${rawTagName}${rawAttrs ? ` ${rawAttrs}` : ''}>${inParagraphs(child)}</${rawTagName}>`
    } else if (child.nodeType !== NodeType.COMMENT_NODE) {
      run += child.toString()
      runHasText ||= Boolean(child.text.trim())
    }
  }
  endRun()
  return html
}

const PICTURE = new Set(['img', 'svg'])

/**
 * A blockquote as one of paragraphs only, with anything else in it, such as a heading, a list or a quote inside it,
 * beside it in its place. MOBI 6 has no CSS, so its files indent all kinds of text with a blockquote, and the walker
 * keeps only the paragraphs of one.
 */
function quoted(quote: Node): string {
  let html = ''
  let paragraphs = ''
  const endQuote = () => {
    if (paragraphs) html += `<blockquote>${paragraphs}</blockquote>`
    paragraphs = ''
  }
  const read = (parent: Node) => {
    for (const child of parent.childNodes) {
      const tag = tagOf(child)
      if (tag === 'p') paragraphs += child.toString()
      else if (WHOLE.has(tag) || PICTURE.has(tag)) {
        endQuote()
        html += child.toString()
      } else read(child)
    }
  }
  read(parseHtml(inParagraphs(quote)))
  endQuote()
  return html
}

interface Section {
  items: HtmlItem[]
  tocTitle: string | null
}

/** A heading's or a paragraph's text, to compare with a chapter's title; empty for anything else. */
function itemText(item: HtmlItem | undefined): string {
  if (item?.kind === 'heading') return item.title
  if (item?.block.type !== 'paragraph') return ''
  return oneLine(item.block.runs.map((run) => ('text' in run ? run.text : ' ')).join('')) ?? ''
}

/**
 * A chapter for each section the table of contents names, holding the unnamed sections after it. What comes before the
 * first one, such as a title page, is left out, as it is in a book split at its headings. A chapter's first heading or
 * paragraph is left out when it only repeats the title.
 */
function tocChapters(sections: readonly Section[]): DraftChapter[] {
  const named: { title: string; items: HtmlItem[] }[] = []
  for (const { items, tocTitle } of sections) {
    if (tocTitle) named.push({ title: tocTitle, items: [...items] })
    else for (const item of items) named.at(-1)?.items.push(item)
  }
  return named.flatMap(({ title, items }) => {
    const repeated = itemText(items[0]).toLowerCase() === title.toLowerCase()
    return singleChapter(repeated ? items.slice(1) : items, title)
  })
}

/**
 * The chapters the headings give, else those the table of contents names when it names at least two sections, as
 * MOBI 6 files often mark a chapter's title with a bold paragraph; else the whole book as one.
 */
function chaptersFrom(sections: readonly Section[], title: string): DraftChapter[] {
  const items = sections.flatMap((section) => section.items)
  const byHeadings = detectChapterLevel(items) !== null
  if (!byHeadings && sections.filter((section) => section.tocTitle).length >= 2) return tocChapters(sections)
  return chaptersOf(items, title).chapters
}

function coverOf(bytes: Uint8Array | null): SourceCover | null {
  const info = bytes && bytes.length <= MAX_MOBI_COVER_BYTES ? sniffImage(bytes) : null
  return bytes && info ? { bytes, info, from: 'mobi' } : null
}

/** Makes a book of a Kindle file's parts. Only the browser can read the file itself, in mobi-open.ts. */
export async function readMobiParts(parts: MobiParts, fileName: string): Promise<DraftBook> {
  const pool = new PicturePool()
  const entry: ReadEntry = async (path) => {
    const data = parts.pictures.get(path)
    return data ? { size: data.length, read: async () => data } : null
  }
  const sections: Section[] = []
  for (const { html, tocTitle } of parts.sections) {
    const root = parseHtml(inParagraphs(parseHtml(html)))
    await pool.load(pictureSources(root), '', entry)
    const items: HtmlItem[] = []
    walkHtml(root, items, { pictures: pool.lookup('') })
    sections.push({ items, tocTitle: oneLine(tocTitle) })
  }
  const title = oneLine(parts.title) ?? titleFromFileName(fileName)
  return {
    title,
    author: parts.authors.map(oneLine).filter(Boolean).join(', '),
    language: languageTag(parts.language) ?? 'en',
    details: {
      ...NO_DETAILS,
      description: cleanDescription(parts.description),
      isbn: parts.isbn ? normalizeIsbn(parts.isbn) : null,
      publisher: oneLine(parts.publisher)?.slice(0, PUBLISHER_MAX) ?? null,
      publishedYear: yearFrom(parts.published),
    },
    cover: coverOf(parts.cover),
    chapters: chaptersFrom(sections, title),
    pictures: pool.pictures,
    pageProgression: parts.pageProgression,
  }
}
