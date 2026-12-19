import { type HTMLElement, type Node, NodeType, TextNode } from 'node-html-parser'
import { isObject } from '../lib/json-shape.ts'
import { cleanText, UploadError } from './blocks.ts'

/**
 * Maths in a book, as a tree of MathML Core elements the server checks against an allowlist, as it checks every other
 * block, rather than a string of MathML it would have to sanitise. The server writes every tag and attribute itself.
 */
export const MATH_TAGS = [
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mover',
  'munder',
  'munderover',
  'mmultiscripts',
  'mprescripts',
  'none',
  'mtable',
  'mtr',
  'mtd',
  'mstyle',
  'mpadded',
  'mphantom',
  'merror',
] as const

export type MathTag = (typeof MATH_TAGS)[number]

export interface MathElement {
  tag: MathTag
  attrs?: Record<string, string>
  children: MathChild[]
}

export type MathChild = string | MathElement

export const MATH_NODES_MAX = 4_000
export const MATH_DEPTH_MAX = 40
export const MATH_TEXT_MAX = 20_000
const VALUE_MAX = 100
const VALUE = /^[A-Za-z0-9 .,%#+-]*$/
const CLASS = /^tml-[A-Za-z0-9-]+$/
/** The largest number a length may hold, and a percentage, so a formula can't draw over the rest of the page. */
const SIZE_MAX = 20
const PERCENT_MAX = 1000

function modestSizes(value: string): boolean {
  if (/\d[eE][+-]?\d/.test(value)) return false
  for (const [, number, percent] of value.matchAll(/(\d+(?:\.\d+)?|\.\d+)(%?)/g))
    if (Number(number) > (percent ? PERCENT_MAX : SIZE_MAX)) return false
  return true
}

const ANYWHERE = ['mathvariant', 'displaystyle', 'scriptlevel', 'mathsize', 'dir', 'class']
const ACCENTS = ['accent', 'accentunder']
const SPACING = ['width', 'height', 'depth', 'lspace', 'voffset']
const OWN: Partial<Record<MathTag, readonly string[]>> = {
  mo: [
    'form',
    'fence',
    'separator',
    'stretchy',
    'symmetric',
    'largeop',
    'movablelimits',
    'lspace',
    'rspace',
    'minsize',
    'maxsize',
    'accent',
  ],
  mover: ACCENTS,
  munder: ACCENTS,
  munderover: ACCENTS,
  mfrac: ['linethickness'],
  mspace: SPACING,
  mpadded: SPACING,
  mtd: ['columnspan', 'rowspan'],
  mtable: ['columnalign', 'rowalign', 'columnspacing', 'rowspacing', 'columnlines', 'rowlines', 'frame'],
}

/** The attributes each element may carry. Colours, styles, links and ids are never among them. */
export const MATH_ATTRS: ReadonlyMap<MathTag, ReadonlySet<string>> = new Map(
  MATH_TAGS.map((tag) => [tag, new Set([...ANYWHERE, ...(OWN[tag] ?? [])])]),
)

const TAGS: ReadonlySet<string> = new Set(MATH_TAGS)
const isMathTag = (tag: string): tag is MathTag => TAGS.has(tag)

/** Whether `name="value"` may sit on `tag`: a listed name, and a short value that can't reach CSS or a URL. */
function allowed(tag: MathTag, name: string, value: string): boolean {
  if (!MATH_ATTRS.get(tag)?.has(name)) return false
  if (value.length > VALUE_MAX || !VALUE.test(value) || !modestSizes(value)) return false
  return name !== 'class' || value.split(' ').every((token) => CLASS.test(token))
}

const invalid = (detail: string) => new UploadError('invalid', detail)

/** Checks an uploaded formula: its shape, its elements and attributes, and the caps on its size. */
export function checkMath(value: unknown): MathChild[] {
  let nodes = 0
  let text = 0
  const children = (list: unknown, depth: number): MathChild[] => {
    if (!Array.isArray(list)) throw invalid('maths children must be a list')
    if (depth > MATH_DEPTH_MAX) throw new UploadError('too-long', `maths nested more than ${MATH_DEPTH_MAX} deep`)
    return list.map((child) => {
      if (++nodes > MATH_NODES_MAX) throw new UploadError('too-long', `maths: more than ${MATH_NODES_MAX} nodes`)
      if (typeof child === 'string') {
        const clean = cleanText(child)
        text += clean.length
        if (text > MATH_TEXT_MAX) throw new UploadError('too-long', `maths: more than ${MATH_TEXT_MAX} characters`)
        return clean
      }
      return element(child, depth)
    })
  }
  const element = (child: unknown, depth: number): MathElement => {
    if (!isObject(child)) throw invalid('a maths node must be text or an element')
    for (const key of Object.keys(child))
      if (key !== 'tag' && key !== 'attrs' && key !== 'children') throw invalid(`unknown maths field "${key}"`)
    const tag = child.tag
    if (typeof tag !== 'string' || !isMathTag(tag)) throw invalid(`unknown maths element "${String(tag)}"`)
    const inner = children(child.children, depth + 1)
    if (child.attrs === undefined) return { tag, children: inner }
    if (!isObject(child.attrs)) throw invalid('maths attributes must be an object')
    const attrs: Record<string, string> = {}
    for (const [name, attr] of Object.entries(child.attrs)) {
      if (typeof attr !== 'string' || !allowed(tag, name, attr))
        throw invalid(`maths attribute "${name}" is not allowed on ${tag}`)
      attrs[name] = attr
    }
    return { tag, attrs, children: inner }
  }
  return children(value, 1)
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Writes a checked formula's elements. Only listed elements and attributes are written; the rest leave their text. */
export function renderMath(children: readonly MathChild[]): string {
  return children
    .map((child) => {
      if (typeof child === 'string') return escapeText(child)
      const inner = renderMath(child.children)
      if (!isMathTag(child.tag)) return inner
      const tag = child.tag
      const attrs = Object.entries(child.attrs ?? {})
        .filter(([name]) => MATH_ATTRS.get(tag)?.has(name))
        .map(([name, value]) => ` ${name}="${escapeText(value).replace(/"/g, '&quot;')}"`)
        .join('')
      return `<${tag}${attrs}>${inner}</${tag}>`
    })
    .join('')
}

const TOKENS = new Set(['mi', 'mn', 'mo', 'ms', 'mtext'])

const localName = (el: HTMLElement) => (el.rawTagName ?? '').toLowerCase().replace(/^[a-z0-9_-]*:/, '')

/**
 * Reads a parsed `<math>` element as a formula: a namespace prefix such as `m:` is stripped, `semantics` gives its
 * first child, an unknown element is unwrapped to its children, and unlisted attributes are dropped. Each element
 * left out with its content, such as an `annotation`, goes to `onDrop`.
 */
export function mathFromHtml(math: HTMLElement, onDrop: (el: HTMLElement) => void = () => {}): MathChild[] {
  const read = (node: Node, inToken: boolean): MathChild[] => {
    if (node instanceof TextNode) {
      const text = node.text.replace(/\s+/g, ' ')
      if (inToken) return [text]
      const trimmed = text.trim()
      return trimmed ? [trimmed] : []
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return []
    const el = node as HTMLElement
    const tag = localName(el)
    if (tag === 'annotation' || tag === 'annotation-xml') {
      onDrop(el)
      return []
    }
    if (tag === 'semantics') {
      const [first, ...rest] = el.childNodes.filter((c) => c.nodeType === NodeType.ELEMENT_NODE) as HTMLElement[]
      for (const other of rest) read(other, false)
      return first ? read(first, false) : []
    }
    const token = TOKENS.has(tag)
    const children = el.childNodes.flatMap((c) => read(c, inToken || token))
    if (!isMathTag(tag)) return children
    if (token) trimEnds(children)
    const attrs: Record<string, string> = {}
    for (const [name, value] of Object.entries(el.attributes))
      if (allowed(tag, name.toLowerCase(), value)) attrs[name.toLowerCase()] = value
    return [Object.keys(attrs).length ? { tag, attrs, children } : { tag, children }]
  }
  return math.childNodes.flatMap((c) => read(c, false))
}

/** Trims the text at a token element's two ends, as MathML does, dropping text left empty. */
function trimEnds(children: MathChild[]): void {
  const first = children[0]
  if (typeof first === 'string') children[0] = first.trimStart()
  const last = children.at(-1)
  if (typeof last === 'string') children[children.length - 1] = last.trimEnd()
  for (let i = children.length - 1; i >= 0; i--) if (children[i] === '') children.splice(i, 1)
}
