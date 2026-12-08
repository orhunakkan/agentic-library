import { type HTMLElement, NodeType } from 'node-html-parser'
import { cleanText } from '../../shared/import/blocks.ts'
import { parseHtml } from '../../shared/import/html.ts'

/**
 * Project Gutenberg's XML OPDS search feed, read into books. Gutenberg expects to retire the XML feeds in 2027, so
 * the move to its OPDS 2 (JSON) feed changes only this file.
 */

export interface GutenbergBook {
  id: number
  title: string
  author: string | null
}

export const TITLE_MAX = 300
export const AUTHOR_MAX = 200
/** The largest book number Folio asks Gutenberg for; its catalogue is near 80,000. */
export const GUTENBERG_ID_MAX = 999_999

const URN = /^urn:gutenberg:(\d+)(?::|$)/
const BOOK_HREF = /\/ebooks\/(\d+)(?:[./?#]|$)/

/** A link of the feed's own to its next page; an entry's links are about the entry. */
const isNext = (element: HTMLElement) =>
  element.rawTagName === 'link' && (element.getAttribute('rel') ?? '').split(/\s+/).includes('next')

const tidy = (text: string, max: number) => cleanText(text).replace(/\s+/g, ' ').trim().slice(0, max).trim()

function bookId(entry: HTMLElement): number | null {
  const urn = URN.exec(entry.querySelector('id')?.text.trim() ?? '')
  const href = urn
    ? null
    : entry
        .querySelectorAll('link')
        .map((link) => BOOK_HREF.exec(link.getAttribute('href') ?? ''))
        .find((match) => match !== null)
  const digits = urn?.[1] ?? href?.[1]
  const id = digits ? Number(digits) : 0
  return id >= 1 && id <= GUTENBERG_ID_MAX ? id : null
}

/** The author from `<author><name>`, or else the first line of `<content>`, which is where Gutenberg's search puts it. */
function authorOf(entry: HTMLElement): string | null {
  const named = entry.querySelector('author name')?.text
  const content = entry.querySelector('content')
  const firstLine = content ? content.structuredText.split('\n').find((line) => line.trim()) : undefined
  const author = tidy(named ?? firstLine ?? '', AUTHOR_MAX)
  return author || null
}

/** The books in one page of a search answer, and whether the feed links a next page. Anything else finds nothing. */
export function parseSearch(xml: string): { books: GutenbergBook[]; next: boolean } {
  const root = parseHtml(xml)
  const feed = root.querySelector('feed')
  if (!feed) return { books: [], next: false }
  const books: GutenbergBook[] = []
  for (const entry of feed.querySelectorAll('entry')) {
    const id = bookId(entry)
    const title = tidy(entry.querySelector('title')?.text ?? '', TITLE_MAX)
    if (id !== null && title) books.push({ id, title, author: authorOf(entry) })
  }
  const next = feed.childNodes.some((node) => node.nodeType === NodeType.ELEMENT_NODE && isNext(node as HTMLElement))
  return { books, next }
}
