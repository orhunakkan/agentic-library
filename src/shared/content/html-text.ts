const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
])

const MAX_CODE_POINT = 0x10ffff

/** Text with its character references read; one that names no character, such as `&#9999999999;`, stays as it is. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (entity, code: string) => {
    if (code.startsWith('#')) {
      const n = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
      return n <= MAX_CODE_POINT ? String.fromCodePoint(n) : entity
    }
    return ENTITIES.get(code.toLowerCase()) ?? entity
  })
}

/**
 * A stored page without the readings of its furigana, which are shown but are no part of its text. Only `renderRuns`
 * writes them, with their text escaped, so they are found as strings.
 */
export const withoutReadings = (html: string): string => html.replace(/<rt data-highlight-skip>[^<]*<\/rt>/g, '')

export function htmlParagraphs(html: string): string[] {
  return withoutReadings(html)
    .split(/<\/(?:p|h3|h4|li|blockquote|pre|th|td)>/i)
    .map((chunk) => decodeEntities(chunk.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).trim())
    .filter(Boolean)
}

interface Element {
  tag: string
  children: Node[]
  /** A formula's `display`, `alttext` and `data-tex`, the only attributes kept. */
  attrs?: Record<string, string>
}
type Node = Element | string

const VOID = new Set(['br'])

function parse(html: string): Node[] {
  const root: Element = { tag: '', children: [] }
  const stack: Element[] = [root]
  for (const match of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+|<)/gi)) {
    const top = stack.at(-1) as Element
    if (match[4] !== undefined) {
      top.children.push(decodeEntities(match[4]))
      continue
    }
    const tag = (match[2] as string).toLowerCase()
    if (match[1]) {
      const at = stack.findLastIndex((e) => e.tag === tag)
      if (at > 0) stack.length = at
    } else if (VOID.has(tag)) {
      top.children.push({ tag, children: [] })
    } else {
      const el: Element =
        tag === 'math' ? { tag, children: [], attrs: mathAttrs(match[3] ?? '') } : { tag, children: [] }
      top.children.push(el)
      stack.push(el)
    }
  }
  return root.children
}

function mathAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const [, name, value] of source.matchAll(/\s(display|alttext|data-tex)="([^"]*)"/g))
    if (name && value !== undefined) attrs[name] = decodeEntities(value)
  return attrs
}

/** A formula as Ask reads it: its TeX between `$` signs (`$$` for display), else the book's alt text, else its text. */
function mathText(el: Element): string {
  const tex = el.attrs?.['data-tex']
  const fence = el.attrs?.display === 'block' ? '$$' : '$'
  if (tex) return fence + tex + fence
  return el.attrs?.alttext || inline(el.children)
}

function inline(nodes: readonly Node[]): string {
  let out = ''
  for (const node of nodes) {
    if (typeof node === 'string') out += node
    else if (node.tag === 'br') out += '\n'
    else if (node.tag === 'code') out += `\`${inline(node.children)}\``
    else if (node.tag === 'math') out += mathText(node)
    else if (node.tag === 'ul' || node.tag === 'ol') out += `\n${list(node, 1)}`
    else out += inline(node.children)
  }
  return out
}

/** A run of spaces is tried only from its first one, so a long run inside a line costs no more than its length. */
const tidy = (text: string) =>
  text
    .replace(/(?<![ \t])[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** The children of `el` that are elements with one of `tags`. */
const childElements = (el: Element, tags: readonly string[]) =>
  el.children.filter((c): c is Element => typeof c !== 'string' && tags.includes(c.tag))

function list(el: Element, depth: number): string {
  const indent = '  '.repeat(depth - 1)
  const items = childElements(el, ['li'])
  return items
    .map((li, i) => {
      const marker = el.tag === 'ol' ? `${i + 1}.` : '-'
      const nested = childElements(li, ['ul', 'ol'])
      const own = tidy(inline(li.children.filter((c) => !nested.includes(c as Element)))).replace(
        /\n/g,
        `\n${indent}  `,
      )
      return [`${indent}${marker} ${own}`, ...nested.map((n) => list(n, depth + 1))].join('\n')
    })
    .join('\n')
}

function rows(el: Element): string[] {
  const out: string[] = []
  for (const child of el.children) {
    if (typeof child === 'string') continue
    if (child.tag === 'tr') {
      const cells = childElements(child, ['td', 'th'])
      out.push(cells.map((c) => tidy(inline(c.children)).replace(/(?<!\s)\s*\n\s*/g, ' ')).join('\t'))
    } else out.push(...rows(child))
  }
  return out
}

function blockText(node: Node): string {
  if (typeof node === 'string') return tidy(node)
  switch (node.tag) {
    case 'pre': {
      const code = node.children.map((c) => (typeof c === 'string' ? c : inline(c.children))).join('')
      return `\`\`\`\n${code.trimEnd()}\n\`\`\``
    }
    case 'ul':
    case 'ol':
      return list(node, 1)
    case 'table':
      return rows(node).join('\n')
    case 'blockquote': {
      const parts = node.children.some((c) => typeof c !== 'string' && c.tag === 'p')
        ? node.children.map((c) => tidy(typeof c === 'string' ? c : inline(c.children))).filter(Boolean)
        : [tidy(inline(node.children))]
      return parts.map((p) => p.replace(/^/gm, '> ')).join('\n>\n')
    }
    default:
      return tidy(inline(node.children))
  }
}

export function htmlTextBlocks(html: string): string[] {
  const blocks: string[] = []
  let heading = ''
  for (const node of parse(withoutReadings(html))) {
    const text = blockText(node)
    if (!text) continue
    if (typeof node !== 'string' && (node.tag === 'h3' || node.tag === 'h4')) {
      heading = heading ? `${heading}\n${text}` : text
      continue
    }
    blocks.push(heading ? `${heading}\n\n${text}` : text)
    heading = ''
  }
  if (heading) blocks.push(heading)
  return blocks
}
