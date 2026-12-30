import { type HTMLElement, type Node, NodeType, parse, TextNode } from 'node-html-parser'
import { codeLang } from '../run-code/langs.ts'
import {
  ALT_MAX,
  type BookBlock,
  cleanAlt,
  cleanText,
  type ImageBlock,
  type InlineStyle,
  type ListBlock,
  type ListItem,
  type MathRun,
  NOTE_MARK_MAX,
  RUBY_MAX,
  type Run,
  type TextRun,
} from './blocks.ts'
import { IMAGE_MIN_SIDE, INLINE_IMAGE_MIN_WIDTH } from './limits.ts'
import { checkMath, MATH_TEXT_MAX, type MathChild, mathFromHtml } from './math.ts'
import { hasText, renderBlock, renderRuns } from './render.ts'

const SKIP = new Set(['hr', 'nav', 'script', 'noscript', 'style', 'iframe', 'object', 'embed'])
const PICTURE = new Set(['img', 'figure', 'svg'])
const STYLES = new Map<string, InlineStyle>([
  ['strong', 'strong'],
  ['b', 'strong'],
  ['em', 'em'],
  ['i', 'em'],
  ['sup', 'sup'],
  ['sub', 'sub'],
])

export type HtmlItem =
  | { kind: 'heading'; level: number; title: string; runs: Run[] }
  | { kind: 'block'; block: BookBlock }

export interface PictureLookup {
  file(src: string): number
  svg(text: string): number
  size(n: number): { width: number; height: number } | null
}

export interface WalkOptions {
  pictures?: PictureLookup
  titleAsCaption?: boolean
  /** Names the file of the book a link's address leads to, or null to keep only the link's text. */
  links?: (href: string) => string | null
  /** The paragraphs of the note a link's address leads to, or null when it leads to no note. */
  notes?: (href: string) => Run[][] | null
}

interface Walk extends WalkOptions {
  lifted: ImageBlock[] | null
}

/**
 * node-html-parser looks tag names up in plain objects, so a tag named like an Object.prototype property, such
 * as `<constructor>` or `<toString>`, closes the elements around it and its text falls out of the paragraph.
 * Renaming those tags before parsing makes them unknown elements like any other.
 */
const PROTOTYPE_TAG = new RegExp(
  `<(/?)(${Object.getOwnPropertyNames(Object.prototype)
    .filter((name) => /^[a-z]+$/i.test(name))
    .join('|')})(?=[\\s/>])`,
  'gi',
)

/**
 * The end tags of a ruby's parts may be left out in HTML, and node-html-parser then drops the part's tag and runs its
 * paragraph into the next. Each part is closed where the next one begins, or where what holds it ends.
 */
function closeRubyParts(html: string): string {
  /** The open part's tag as it is written, as the parser pairs tags by their case too. */
  let open = ''
  return html.replace(/<(\/?)(ruby|rtc|rb|rt|rp)(?=[\s/>])[^>]*>/gi, (tag, slash: string, name: string) => {
    if (slash && name === open) {
      open = ''
      return tag
    }
    const closed = open ? `</${open}>${tag}` : tag
    open = slash || /^(?:ruby|rtc)$/i.test(name) ? '' : name
    return closed
  })
}

export function parseHtml(html: string): HTMLElement {
  const named = html.replace(PROTOTYPE_TAG, '<$1x-$2')
  return parse(/<ruby/i.test(named) ? closeRubyParts(named) : named, {
    comment: false,
    blockTextElements: { script: true, noscript: true, style: true },
  })
}

/** An element's tag name in lower case; empty for text and any other node. */
export function tagOf(node: Node): string {
  return node.nodeType === NodeType.ELEMENT_NODE ? ((node as HTMLElement).rawTagName ?? '').toLowerCase() : ''
}

/** What a ruby holds beside its base text: its readings, and the brackets shown where a ruby isn't. */
export const READING_TAGS = ['rt', 'rp', 'rtc']

const isReading = (node: Node) => READING_TAGS.includes(tagOf(node))

/** A node's text without the readings in it. */
function baseText(node: Node): string {
  if (isReading(node)) return ''
  return node.childNodes.length ? node.childNodes.map(baseText).join('') : node.text
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ')
}

const isText = (run: Run | ListBlock): run is TextRun => 'text' in run

function mergeText(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const run of runs) {
    const last = out.at(-1)
    if ('text' in run && !run.style && !run.ruby) {
      if (!run.text) continue
      if (last && 'text' in last && !last.style && !last.ruby && last.link === run.link) {
        out[out.length - 1] = { ...last, text: last.text + run.text }
        continue
      }
    }
    out.push(run)
  }
  return out
}

/** The tokens of an element's `epub:type`, such as `footnote` or `noteref`. */
export function epubTypes(el: HTMLElement): string[] {
  return (el.getAttribute('epub:type') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
}

const NOTE_TYPES = ['footnote', 'endnote', 'rearnote', 'note']
const NOTE_ROLES = ['doc-footnote', 'doc-endnote']

/** Whether an element is a note by its `epub:type` or `role`, as an EPUB 3 footnote's `<aside>` is. */
export function isNoteElement(el: HTMLElement): boolean {
  return epubTypes(el).some((t) => NOTE_TYPES.includes(t)) || NOTE_ROLES.includes(el.getAttribute('role') ?? '')
}

/** An aside left out of the text: a note, which opens from its reference, or a pull quote, which repeats the text. */
function asideLeftOut(el: HTMLElement): boolean {
  return isNoteElement(el) || epubTypes(el).includes('pullquote') || el.getAttribute('role') === 'doc-pullquote'
}

/** `<math>`, or `<m:math>` with any namespace prefix. */
const isMath = (tag: string) => /^(?:[a-z0-9_-]+:)?math$/.test(tag)

/** Whether an anchor is typed as a reference to a note. */
export function isNoteReference(anchor: HTMLElement): boolean {
  return epubTypes(anchor).includes('noteref') || anchor.getAttribute('role') === 'doc-noteref'
}

const TEX = /^(?:application\/x-tex|text\/x-tex|application\/x-latex|tex|latex)$/i

/**
 * A formula as a maths run: `display` from `display="block"`, `alt` from `alttext`, and `tex` from a TeX annotation,
 * which Temml writes for Markdown maths. A formula over the caps the server takes keeps only its alt text, or its
 * text.
 */
function mathRun(el: HTMLElement): MathRun | TextRun {
  let tex = ''
  const math = mathFromHtml(el, (dropped) => {
    if (!tex && TEX.test(dropped.getAttribute('encoding') ?? '')) tex = dropped.text.trim()
  })
  const alt = cleanAlt(el.getAttribute('alttext') ?? '').slice(0, ALT_MAX)
  const run: MathRun = { math }
  if (el.getAttribute('display') === 'block') run.display = true
  if (alt) run.alt = alt
  if (tex && tex.length <= MATH_TEXT_MAX) run.tex = tex
  try {
    checkMath(math)
    return run
  } catch {
    return { text: alt || collapse(el.text).trim() }
  }
}

/** The text of a link to a note, cleaned as the server cleans a marker. */
const linkText = (anchor: HTMLElement) => cleanText(collapse(baseText(anchor))).trim()

/**
 * What a link to a note becomes: the note, marked with the link's text, or with `*` when it has none. A link that
 * isn't typed as a reference and holds more words than a marker keeps them, with the note marked `*` after them.
 */
function noteLink(anchor: HTMLElement, walk: Walk): { body: Run[][]; mark: string; keepText: boolean } | null {
  const href = anchor.getAttribute('href')?.trim()
  const body = href && walk.notes?.(href)
  if (!body) return null
  const text = linkText(anchor)
  if (text.length > NOTE_MARK_MAX && !isNoteReference(anchor)) return { body, mark: '*', keepText: true }
  return { body, mark: text.slice(0, NOTE_MARK_MAX).trim() || '*', keepText: false }
}

function linked(anchor: HTMLElement, walk: Walk): Run[] {
  const note = noteLink(anchor, walk)
  if (note && !note.keepText) return [{ note: note.mark, body: note.body }]
  const inner = inlineRuns(anchor, walk)
  if (note) return [...inner, { note: note.mark, body: note.body }]
  const href = anchor.getAttribute('href')?.trim()
  const link = href && walk.links?.(href)
  return link ? inner.map((run) => ('text' in run ? { ...run, link } : run)) : inner
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const DRAWING = 'path, rect, circle, ellipse, line, polyline, polygon, text, use, foreignObject'

function framedImage(svg: HTMLElement): string | null {
  const images = svg.querySelectorAll('image')
  if (images.length !== 1 || svg.querySelectorAll(DRAWING).length) return null
  const image = images[0] as HTMLElement
  return image.getAttribute('href') ?? image.getAttribute('xlink:href') ?? null
}

function svgDocument(svg: HTMLElement): string {
  const text = svg.toString().replace(/&nbsp;/g, '&#160;')
  const open = /^<svg\b[^>]*>/i.exec(text)?.[0] ?? ''
  let root = open
  if (!/\sxmlns\s*=/.test(root)) root = root.replace(/^<svg\b/i, `<svg xmlns="${SVG_NS}"`)
  if (/\bxlink:/.test(text) && !/\sxmlns:xlink\s*=/.test(root))
    root = root.replace(/^<svg\b/i, `<svg xmlns:xlink="${XLINK_NS}"`)
  return root + text.slice(open.length)
}

function pictureOf(el: HTMLElement, pictures: PictureLookup): { n: number; alt: string; title: string } | null {
  if (tagOf(el) === 'img') {
    const src = el.getAttribute('src')?.trim()
    if (!src) return null
    return { n: pictures.file(src), alt: cleanAlt(el.getAttribute('alt') ?? ''), title: el.getAttribute('title') ?? '' }
  }
  const label = el.getAttribute('aria-label') ?? el.querySelector('title')?.text ?? ''
  const framed = framedImage(el)
  const n = framed ? pictures.file(framed.trim()) : pictures.svg(svgDocument(el))
  return { n, alt: cleanAlt(label), title: '' }
}

const isSpacer = (size: { width: number; height: number } | null) =>
  size !== null && (size.width < IMAGE_MIN_SIDE || size.height < IMAGE_MIN_SIDE)

function captionOf(text: string, walk: Walk): Run[] | undefined {
  const runs = walk.titleAsCaption ? trimRuns([{ text: collapse(text) }]) : []
  return runs.length ? runs : undefined
}

function imageBlock(n: number, alt: string, caption?: Run[]): ImageBlock {
  return caption ? { type: 'image', image: n, alt, caption } : { type: 'image', image: n, alt }
}

function inlinePicture(el: HTMLElement, walk: Walk): Run[] {
  const pictures = walk.pictures
  const picture = pictures && pictureOf(el, pictures)
  if (!pictures || !picture) return []
  const size = pictures.size(picture.n)
  if (isSpacer(size)) return []
  if (walk.lifted && (!size || size.width >= INLINE_IMAGE_MIN_WIDTH)) {
    walk.lifted.push(imageBlock(picture.n, picture.alt, captionOf(picture.title, walk)))
    return []
  }
  return picture.alt ? [{ text: picture.alt }] : []
}

/** A base's runs as one with its reading, or as they are when it has none or holds what can't have one. */
function withReading(base: readonly Run[], reading: string | undefined): Run[] {
  const runs = mergeText([...base])
  const texts = runs.filter(isText)
  const text = texts
    .map((run) => run.text)
    .join('')
    .trim()
  if (!reading || !text || texts.length < runs.length || texts.some((run) => run.style === 'code')) return runs
  const run: TextRun = { text, ruby: reading }
  const [{ style, link } = {}] = texts
  if (style && texts.every((other) => other.style === style)) run.style = style
  if (link && texts.every((other) => other.link === link)) run.link = link
  return [run]
}

/** An `<rt>`'s text, cleaned as the server cleans it; empty when it is longer than the server takes. */
function readingOf(rt: Node): string {
  const reading = cleanText(collapse(rt.text)).trim()
  return reading.length > RUBY_MAX ? '' : reading
}

/**
 * A `<ruby>`: one run for each base, with the `<rt>` after it as its reading. Several `<rb>` followed by several
 * `<rt>` pair in order, and a base left without one is plain text. White space between the parts is layout.
 */
function rubyRuns(ruby: Node, walk: Walk): Run[] {
  const out: Run[] = []
  let bases: Run[][] = []
  let readings: string[] = []
  /** Whether the last base is text outside any `<rb>`, which what follows belongs to. */
  let openBase = false
  const endGroup = () => {
    out.push(...bases.flatMap((base, i) => withReading(base, readings[i])))
    bases = []
    readings = []
    openBase = false
  }
  const read = (parent: Node) => {
    for (const child of parent.childNodes) {
      const tag = tagOf(child)
      if (tag === 'rbc') {
        read(child)
        continue
      }
      if (tag === 'rt') {
        readings.push(readingOf(child))
        openBase = false
        continue
      }
      if (isReading(child)) continue
      const inside = tag !== 'rb'
      if (inside && !openBase && child instanceof TextNode && !child.text.trim()) continue
      if (readings.length) endGroup()
      if (!openBase || !inside) bases.push([])
      bases.at(-1)?.push(...(inside ? inlineNode(child, walk) : inlineRuns(child, walk)))
      openBase = inside
    }
  }
  read(ruby)
  endGroup()
  return out
}

function inlineFigure(figure: HTMLElement, walk: Walk): Run[] {
  const start = walk.lifted?.length ?? 0
  const runs = figure.childNodes
    .filter((child) => tagOf(child) !== 'figcaption')
    .flatMap((child) => inlineNode(child, walk))
  if (walk.lifted) attachCaption(walk.lifted, start, figure, walk)
  return runs
}

function inlineNode(node: Node, walk: Walk): Run[] {
  if (node instanceof TextNode) return [{ text: collapse(node.text) }]
  if (node.nodeType !== NodeType.ELEMENT_NODE) return []
  const tag = tagOf(node)
  if (SKIP.has(tag) || isReading(node) || (tag === 'aside' && asideLeftOut(node as HTMLElement))) return []
  if (tag === 'ruby') return rubyRuns(node, walk)
  if (PICTURE.has(tag)) {
    if (!walk.pictures) return []
    return tag === 'figure' ? inlineFigure(node as HTMLElement, walk) : inlinePicture(node as HTMLElement, walk)
  }
  if (tag === 'br') return [{ br: true }]
  if (isMath(tag)) return [mathRun(node as HTMLElement)]
  if (tag === 'code') return [{ text: collapse(baseText(node)), style: 'code' }]
  if (tag === 'a') return linked(node as HTMLElement, walk)
  const inner = inlineRuns(node, walk)
  const style = STYLES.get(tag)
  if (!style || !renderRuns(inner).trim()) return inner
  return inner.map((run) => ('text' in run && !run.style ? { ...run, style } : run))
}

function inlineRuns(node: Node, walk: Walk): Run[] {
  return mergeText(node.childNodes.flatMap((c) => inlineNode(c, walk)))
}

function trimSequence<T extends Run | ListBlock>(items: readonly T[]): T[] {
  const out = [...items]
  while (out.length) {
    const first = trimEdge(out[0] as T, /^\s+/)
    if (first) {
      out[0] = first
      break
    }
    out.shift()
  }
  while (out.length) {
    const last = trimEdge(out[out.length - 1] as T, /\s+$/)
    if (last) {
      out[out.length - 1] = last
      break
    }
    out.pop()
  }
  return out
}

function trimEdge<T extends Run | ListBlock>(item: T, edge: RegExp): T | null {
  if ('br' in item) return null
  if (!isText(item) || item.style || item.ruby) return item
  const text = item.text.replace(edge, '')
  return text ? ({ ...item, text } as T) : null
}

const trimRuns = (runs: Run[]): Run[] => trimSequence(runs)

function codeOf(pre: HTMLElement): BookBlock {
  const children = pre.childNodes.filter((c) => c.nodeType === NodeType.ELEMENT_NODE)
  const code = children.length === 1 && tagOf(children[0] as Node) === 'code' ? (children[0] as HTMLElement) : null
  const lang = codeLang(code ? [pre, code] : [pre])
  const text = baseText(pre)
  return lang ? { type: 'code', text, lang } : { type: 'code', text }
}

function listItem(li: Node, walk: Walk): ListItem {
  const parts: (Run | ListBlock)[] = []
  const rendered = () => parts.some((p) => !isText(p) || p.style || p.text)
  for (const part of li.childNodes) {
    const tag = tagOf(part)
    if (tag === 'ul' || tag === 'ol') parts.push(listBlock(part as HTMLElement, walk))
    else if (tag === 'p' || tag === 'div') {
      if (rendered()) parts.push({ text: ' ' })
      parts.push(...trimRuns(inlineRuns(part, walk)))
    } else if (tag === 'pre') parts.push({ br: true }, { text: collapse(baseText(part)).trim(), style: 'code' })
    else parts.push(...inlineNode(part, walk))
  }
  const trimmed = trimSequence(parts)
  const runs = mergeText(trimmed.filter((p): p is Run => !('type' in p)))
  const lists = trimmed.filter((p): p is ListBlock => 'type' in p)
  return lists.length ? { runs, lists } : { runs }
}

function listItems(list: HTMLElement, walk: Walk): ListItem[] {
  return list.childNodes.filter((li) => tagOf(li) === 'li').map((li) => listItem(li, walk))
}

function listBlock(el: HTMLElement, walk: Walk): ListBlock {
  return { type: 'list', ordered: tagOf(el) === 'ol', items: listItems(el, walk) }
}

function tableRows(table: HTMLElement, walk: Walk): { head: Run[][][]; body: Run[][][] } {
  const head: Run[][][] = []
  const body: Run[][][] = []
  for (const section of table.childNodes) {
    const tag = tagOf(section)
    if (tag !== 'thead' && tag !== 'tbody' && tag !== 'tr') continue
    const rows = tag === 'tr' ? [section] : section.childNodes.filter((r) => tagOf(r) === 'tr')
    for (const row of rows) {
      const cells = row.childNodes.filter((c) => tagOf(c) === 'th' || tagOf(c) === 'td')
      if (cells.every((c) => !c.text.trim() && !(walk.pictures && (c as HTMLElement).querySelector('img, svg'))))
        continue
      ;(tag === 'thead' ? head : body).push(cells.map((c) => trimRuns(inlineRuns(c, walk))))
    }
  }
  return { head, body }
}

function quotedParagraphs(el: HTMLElement): HTMLElement[] {
  return el.childNodes.flatMap((c) => {
    const tag = tagOf(c)
    if (tag === 'p') return [c as HTMLElement]
    return tag === 'header' || tag === 'footer' || tag === 'div' ? quotedParagraphs(c as HTMLElement) : []
  })
}

function blockquote(el: HTMLElement, walk: Walk): BookBlock {
  const paragraphs = quotedParagraphs(el)
  return {
    type: 'blockquote',
    paragraphs: paragraphs.length
      ? paragraphs.map((p) => trimRuns(inlineRuns(p, walk)))
      : [trimRuns(inlineRuns(el, walk))],
  }
}

function figureCaption(figure: HTMLElement, walk: Walk): Run[] {
  const el = figure.childNodes.find((c) => tagOf(c) === 'figcaption')
  return el ? trimRuns(inlineRuns(el, { ...walk, lifted: null })) : []
}

function attachCaption(blocks: ImageBlock[], start: number, figure: HTMLElement, walk: Walk): boolean {
  const caption = figureCaption(figure, walk)
  if (!hasText(renderRuns(caption))) return true
  const last = blocks.slice(start).at(-1)
  if (!last) return false
  last.caption = caption
  return true
}

export function walkHtml(node: Node, out: HtmlItem[], options: WalkOptions = {}): void {
  walk(node, out, { ...options, lifted: [] })
}

function pushBlock(out: HtmlItem[], block: BookBlock): void {
  if (renderBlock(block) || block.type === 'image') out.push({ kind: 'block', block })
}

function emitWithLifted(out: HtmlItem[], state: Walk, make: (walk: Walk) => HtmlItem | BookBlock): void {
  const lifted: ImageBlock[] = []
  const item = make({ ...state, lifted })
  if ('kind' in item) out.push(item)
  else pushBlock(out, item)
  for (const block of lifted) pushBlock(out, block)
}

function walkElement(el: HTMLElement, out: HtmlItem[], state: Walk): void {
  const tag = tagOf(el)
  const heading = /^h([1-6])$/.exec(tag)
  if (heading) {
    emitWithLifted(out, state, (lifting) => ({
      kind: 'heading',
      level: Number(heading[1]),
      title: collapse(plainTitle(el, state)).trim(),
      runs: trimRuns(inlineRuns(el, lifting)),
    }))
    return
  }
  switch (tag) {
    case 'p':
      emitWithLifted(out, state, (lifting) => ({ type: 'paragraph', runs: trimRuns(inlineRuns(el, lifting)) }))
      return
    case 'pre':
      pushBlock(out, codeOf(el))
      return
    case 'ul':
    case 'ol':
      emitWithLifted(out, state, (lifting) => listBlock(el, lifting))
      return
    case 'table':
      emitWithLifted(out, state, (lifting) => ({ type: 'table', ...tableRows(el, lifting) }))
      return
    case 'blockquote':
      emitWithLifted(out, state, (lifting) => blockquote(el, lifting))
      return
  }
  if (isMath(tag)) {
    pushBlock(out, { type: 'paragraph', runs: [mathRun(el)] })
    return
  }
  if (PICTURE.has(tag)) {
    if (state.pictures) blockPicture(el, out, state)
    return
  }
  if (!SKIP.has(tag) && !(tag === 'aside' && asideLeftOut(el))) walk(el, out, state)
}

function walk(node: Node, out: HtmlItem[], state: Walk, except = ''): void {
  for (const child of node.childNodes) {
    if (child.nodeType !== NodeType.ELEMENT_NODE) continue
    const el = child as HTMLElement
    if (tagOf(el) === except) continue
    walkElement(el, out, state)
  }
}

/** A formula as a title names it: by its TeX, else its alt text, else its text. */
function mathTitle(el: HTMLElement): string {
  const run = mathRun(el)
  if ('text' in run) return run.text
  const text = (children: readonly MathChild[]): string =>
    children.map((child) => (typeof child === 'string' ? child : text(child.children))).join('')
  return run.tex ? `$${run.tex}$` : run.alt || text(run.math)
}

/**
 * A heading's text as its title: the text the reader sees, with a formula named as mathTitle names it, and without
 * note markers, readings or the parts the walker leaves out.
 */
function plainTitle(node: Node, walk: Walk): string {
  if (node instanceof TextNode) return node.text
  if (node.nodeType !== NodeType.ELEMENT_NODE) return ''
  const el = node as HTMLElement
  const tag = tagOf(el)
  if (SKIP.has(tag) || isReading(el) || (tag === 'aside' && asideLeftOut(el))) return ''
  if (isMath(tag)) return mathTitle(el)
  const note = tag === 'a' ? noteLink(el, walk) : null
  if (note && !note.keepText) return ''
  return el.childNodes.map((child) => plainTitle(child, walk)).join('')
}

/**
 * A note's paragraphs, read with the inline walker and no pictures: each `<p>` in it, or the whole note as one
 * paragraph when it has none. A reference inside a note keeps only its text, as a note never holds another.
 */
export function noteParagraphs(note: HTMLElement): Run[][] {
  const state: Walk = { lifted: null }
  const paragraphs = note.querySelectorAll('p')
  return (paragraphs.length ? paragraphs : [note])
    .map((p) => trimRuns(inlineRuns(p, state)))
    .filter((runs) => hasText(renderRuns(runs)))
}

function blockPicture(el: HTMLElement, out: HtmlItem[], state: Walk): void {
  const pictures = state.pictures as PictureLookup
  if (tagOf(el) !== 'figure') {
    const picture = pictureOf(el, pictures)
    if (picture && !isSpacer(pictures.size(picture.n)))
      out.push({ kind: 'block', block: imageBlock(picture.n, picture.alt, captionOf(picture.title, state)) })
    return
  }
  const start = out.length
  walk(el, out, state, 'figcaption')
  const images = out
    .slice(start)
    .flatMap((item) => (item.kind === 'block' && item.block.type === 'image' ? [item.block] : []))
  if (!attachCaption(images, 0, el, state))
    out.push({ kind: 'block', block: { type: 'image', image: 0, alt: '', caption: figureCaption(el, state) } })
}
