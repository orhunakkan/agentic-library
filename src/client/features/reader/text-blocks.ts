import { offsetOf, rangeFor, readPage } from '~/client/features/highlights/dom-text'

/** A block of a page's text a strip of handwriting can follow, and where its first character that isn't a space is. */
export interface TextBlock {
  element: HTMLElement
  /** Its place in the page's text, as `readPage` reads it. */
  start: number
}

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, dd, dt, blockquote, div'

/** What is kept whole, as a strip inside one would break it up: text in one belongs to the outermost of them. */
const WHOLE = 'table, figure, pre, aside'

/** What holds its strips inside, as only a list's items may be between them. */
const ITEMS = 'li, dd, dt'

const NESTED_LISTS = ':scope > ul, :scope > ol, :scope > dl'

/** The block in `root` holding a text node, or null for text loose in the root. */
function blockOf(root: HTMLElement, node: Text): HTMLElement | null {
  let nearest: HTMLElement | null = null
  let whole: HTMLElement | null = null
  for (let element = node.parentElement; element && element !== root; element = element.parentElement) {
    if (!nearest && element.matches(BLOCKS)) nearest = element
    if (element.matches(WHOLE)) whole = element
  }
  return whole ?? nearest
}

/**
 * The blocks of a page's text, in order: each paragraph, heading, list item or quote with text of its own, and each
 * table, figure, listing or aside whole. Text in `[data-highlight-skip]` isn't the page's, and text loose in the root
 * belongs to none.
 */
export function textBlocks(root: HTMLElement): TextBlock[] {
  const page = readPage(root)
  const blocks = new Map<HTMLElement, TextBlock>()
  for (const [i, node] of page.nodes.entries()) {
    const at = node.data.search(/\S/)
    const element = at < 0 ? null : blockOf(root, node)
    if (element && !blocks.has(element)) blocks.set(element, { element, start: offsetOf(page.lengths, i, at) })
  }
  return [...blocks.values()]
}

/** The block a place in a page's text is in: the last starting at or before it, else the first; null with no blocks. */
export function blockAt(root: HTMLElement, offset: number): TextBlock | null {
  const blocks = textBlocks(root)
  return blocks.findLast((block) => block.start <= offset) ?? blocks[0] ?? null
}

const isStrip = (element: Element | null): element is HTMLElement => element?.matches('[data-ink-strip]') ?? false

/** The strips below a block already, in order. */
function stripsBelow(block: HTMLElement): HTMLElement[] {
  if (block.matches(ITEMS)) return [...block.children].filter(isStrip)
  const strips: HTMLElement[] = []
  for (let next = block.nextElementSibling; isStrip(next); next = next.nextElementSibling) strips.push(next)
  return strips
}

/** Whether a strip is below `block` already. */
export const isPlaced = (block: HTMLElement, strip: HTMLElement): boolean => stripsBelow(block).includes(strip)

/**
 * Puts a strip below a block and any strips there already: after it, or inside a list's item, before the first list
 * nested in it or at its end, so the list stays valid. A strip that is there already stays where it is.
 */
export function placeStrip(block: HTMLElement, strip: HTMLElement): void {
  if (isPlaced(block, strip)) return
  const last = stripsBelow(block).at(-1)
  if (last) last.after(strip)
  else if (block.matches(ITEMS)) block.insertBefore(strip, block.querySelector(NESTED_LISTS))
  else block.after(strip)
}

/** Where the window's free band begins, below the site's bar. */
export const bandTop = () =>
  Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--site-nav-h')) || 0

/** The boxes a range's text is drawn in, without the empty ones collapsed white space leaves. */
const drawnBoxes = (range: Range) => [...range.getClientRects()].filter((box) => box.width > 0 || box.height > 0)

/** The first character from `from` on with a box, and whether that box has reached the place. */
function charReached(node: Text, from: number, range: Range, reached: (box: DOMRect) => boolean): boolean {
  for (let j = from; j < node.length; j++) {
    range.setStart(node, j)
    range.setEnd(node, j + 1)
    const box = drawnBoxes(range)[0]
    if (box) return reached(box)
  }
  return true
}

/** Searches `node` by halves for the first character whose box has reached the place. */
function firstCharReached(node: Text, range: Range, reached: (box: DOMRect) => boolean): number {
  let low = 0
  let high = node.length - 1
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (charReached(node, mid, range, reached)) high = mid
    else low = mid + 1
  }
  return low
}

/**
 * The page-text offset of the first character in `root` whose box has `reached` a place, or null when none has, as
 * the first character at the top of the window or in a spread. `reached` must hold from some character to the page's
 * end, as "at or below the band's top" or "at or past the spread's start edge" do, so a text node running into the
 * place, as a long paragraph does, is searched by halves.
 */
export function firstTextReached(root: HTMLElement, reached: (box: DOMRect) => boolean): number | null {
  const page = readPage(root)
  const range = document.createRange()
  for (const [i, node] of page.nodes.entries()) {
    range.selectNodeContents(node)
    const last = drawnBoxes(range).at(-1)
    if (!last || !reached(last)) continue
    return offsetOf(page.lengths, i, firstCharReached(node, range, reached))
  }
  return null
}

/** A one-character range at a page-text offset in `root`. */
export const rangeAt = (root: HTMLElement, offset: number) => {
  const page = readPage(root)
  return rangeFor(page, offset, Math.min(offset + 1, page.text.length))
}

/** How tall a page is without the handwritten notes shown in its text, which hold none of its words. */
export const textHeight = (article: HTMLElement): number =>
  [...article.querySelectorAll<HTMLElement>('[data-ink-strip]')].reduce(
    (height, strip) => height - strip.offsetHeight,
    article.offsetHeight,
  )
