import type { SpeechBlock, SpeechBlockKind, SpeechPageText } from '../read-aloud/speech-text.ts'
import type { CodeTokens, MdNode, RenderedMarkdown } from './md-node.ts'

/** A code listing's text: each line's runs, with the lines joined by line breaks, as `CodeFence` draws it. */
export function codeText(code: CodeTokens): string {
  return code.lines.map((line) => line.map(([text]) => text).join('')).join('\n')
}

/** The elements whose text is a block of its own, and the kind of block each makes. */
const BLOCK_KIND: Partial<Record<string, SpeechBlockKind>> = {
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  p: 'text',
  li: 'text',
  td: 'text',
  th: 'text',
  blockquote: 'text',
  dt: 'text',
  dd: 'text',
  summary: 'text',
  pre: 'code',
}

interface Owner {
  kind: SpeechBlockKind
}

/**
 * The text of a rendered Markdown file as `MdView` draws it, leaving out what the view marks `data-highlight-skip`:
 * the front matter table, alert titles, picture placeholders and run buttons. Its offsets are the ones `readPage` gives
 * for the view's root, which is what highlights anchor to and read aloud marks. Each heading, paragraph, list item,
 * table cell, quote and listing is a block, and a code fence is a `code` block, which read aloud announces.
 */
export function mdText(markdown: RenderedMarkdown): SpeechPageText {
  let text = ''
  const blocks: SpeechBlock[] = []
  let current: { block: SpeechBlock; owner: Owner } | null = null

  const add = (chunk: string, owner: Owner) => {
    if (!chunk) return
    const start = text.length
    text += chunk
    if (current && current.owner === owner && current.block.end === start) {
      current.block.end = text.length
      return
    }
    const block: SpeechBlock = { start, end: text.length, kind: owner.kind }
    blocks.push(block)
    current = { block, owner }
  }

  const walk = (nodes: readonly MdNode[], owner: Owner) => {
    for (const node of nodes) {
      if (node.t === 'text') add(node.v, owner)
      else if (node.t === 'link' || node.t === 'alert') walk(node.c, owner)
      else if (node.t === 'code') {
        current = null
        add(codeText(node.code), { kind: 'code' })
        current = null
      } else if (node.t === 'el') {
        const kind = BLOCK_KIND[node.tag]
        if (node.tag === 'br') current = null
        if (!kind) {
          walk(node.c, owner)
          continue
        }
        current = null
        /** Inside a listing everything stays code. */
        walk(node.c, owner.kind === 'code' ? owner : { kind })
        current = null
      }
    }
  }

  walk(markdown.nodes, { kind: 'text' })
  return { text, blocks }
}
