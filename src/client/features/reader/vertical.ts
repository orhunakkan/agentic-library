import type { PageKey } from './page-keys'

/** A page's HTML in pieces: a tag, an entity, or text up to either. */
const PIECES = /<[^>]*>|&[^;\s]+;|[^<&]+|[<&]/g
/** What is left as it is: code and maths, set horizontally or on their side, and readings. */
const LEFT_ALONE = new Set(['pre', 'code', 'math', 'rt'])
/** The tags text runs on across, so a digit in one touches a letter beside it. Not a button, which is a note's marker. */
const INLINE = new Set(['a', 'b', 'em', 'i', 'strong', 'sub', 'sup', 'span', 'ruby'])

/** A number of one or two digits that is no part of a longer one or of a word. */
const SHORT_NUMBER = /(?<![\p{Script=Latin}\d]|\d[.,])\d{1,2}(?![\p{Script=Latin}\d]|[.,]\d)/gu
/** Two exclamation or question marks, and no more. */
const MARK_PAIR = /(?<![!?])[!?]{2}(?![!?])/g

interface TextSpan {
  start: number
  end: number
}

/** Collects running text from HTML pieces, skipping `LEFT_ALONE` subtrees and tracking each text piece's start offset. */
function collectRunningText(pieces: readonly string[]): { text: string; starts: Map<number, number> } {
  let text = ''
  const starts = new Map<number, number>()
  let leftAlone: string | null = null
  for (const [i, piece] of pieces.entries()) {
    const tag = /^<\/?([a-z][a-z0-9]*)/i.exec(piece)?.[1]?.toLowerCase()
    if (leftAlone) {
      if (tag === leftAlone && piece.startsWith('</')) leftAlone = null
      continue
    }
    if (tag) {
      if (LEFT_ALONE.has(tag)) leftAlone = tag
      if (!INLINE.has(tag)) text += '\n'
      continue
    }
    if (piece.startsWith('&')) {
      text += '\n'
      continue
    }
    starts.set(i, text.length)
    text += piece
  }
  return { text, starts }
}

/** Finds all upright-eligible short numbers and mark pairs in running text, sorted by start offset. */
function uprightSpans(text: string): TextSpan[] {
  return [...text.matchAll(SHORT_NUMBER), ...text.matchAll(MARK_PAIR)]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .sort((a, b) => a.start - b.start)
}

/** Wraps upright spans contained wholly within `piece` in `<span class="tcy">`. */
function wrapPiece(piece: string, pieceStart: number, spans: readonly TextSpan[]): string {
  let out = ''
  let at = 0
  for (const span of spans) {
    const from = span.start - pieceStart
    const to = span.end - pieceStart
    /** One that runs on into another tag, as 1<em>2</em>, stays on its side. */
    if (from < at || to > piece.length) continue
    out += `${piece.slice(at, from)}<span class="tcy">${piece.slice(from, to)}</span>`
    at = to
  }
  return out + piece.slice(at)
}

/**
 * A page's HTML with its short numbers and pairs of marks upright in vertical lines, as Japanese and Chinese books set
 * them: each goes in `<span class="tcy">`, which app.css draws across the line. The text stays the same.
 */
export function uprightNumbers(html: string): string {
  const pieces = html.match(PIECES) ?? []
  const { text, starts } = collectRunningText(pieces)
  const upright = uprightSpans(text)
  let next = 0
  return pieces
    .map((piece, i) => {
      const start = starts.get(i)
      if (start === undefined) return piece
      const end = start + piece.length
      const spans: TextSpan[] = []
      for (let span = upright[next]; span && span.start < end; span = upright[++next]) spans.push(span)
      return wrapPiece(piece, start, spans)
    })
    .join('')
}

/** What is kept whole and horizontal in vertical text, and scrolls inside when it is larger than the screen. */
const WHOLE = 'pre, table, figure, math[display="block"]'
/** Marks a block that scrolls inside, with the ways it does: `x`, `y` or both. */
const SCROLLS = 'data-scrolls'

/** Marks the blocks of a page that scroll inside, and lets the keyboard reach them. */
export function markScrollers(flow: HTMLElement): void {
  for (const block of flow.querySelectorAll(WHOLE)) {
    const ways = [
      ...(block.scrollWidth > block.clientWidth + 1 ? ['x'] : []),
      ...(block.scrollHeight > block.clientHeight + 1 ? ['y'] : []),
    ]
    if (ways.length) {
      block.setAttribute(SCROLLS, ways.join(' '))
      block.setAttribute('tabindex', '0')
    } else if (block.hasAttribute(SCROLLS)) {
      block.removeAttribute(SCROLLS)
      block.removeAttribute('tabindex')
    }
  }
}

/** Whether a touch on `target` drags a block sideways, so it is no swipe of the page. */
export const dragsSideways = (target: EventTarget | null): boolean =>
  (target as Element | null)?.closest?.(`[${SCROLLS}~="x"]`) != null

/** Whether a key press scrolls the block it is in, which can still go that way, rather than moving the page. */
export function scrollsFirst({ key, shiftKey, target }: Pick<PageKey, 'key' | 'shiftKey' | 'target'>): boolean {
  const block = (target as Element | null)?.closest?.(`[${SCROLLS}]`)
  if (!block) return false
  if (key === 'ArrowLeft') return block.scrollLeft >= 1
  if (key === 'ArrowRight') return block.scrollLeft + block.clientWidth <= block.scrollWidth - 1
  if (key === 'PageUp' || (key === ' ' && shiftKey)) return block.scrollTop >= 1
  if (key === 'PageDown' || key === ' ') return block.scrollTop + block.clientHeight <= block.scrollHeight - 1
  return false
}
