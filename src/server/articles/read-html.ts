import { parseHTML } from 'linkedom'
import { type DraftResult, draftArticle } from '../../shared/articles/article-draft.ts'
import { readDocument } from '../../shared/articles/read-document.ts'

/**
 * The largest draft answered, as the length of its JSON: far more than the longest article Folio keeps, and little
 * enough that the server isn't held up taking it in. A page of hundreds of thousands of empty-looking paragraphs is
 * much larger as a draft than as HTML.
 */
const MAX_DRAFT_LENGTH = 16 * 1024 * 1024

/** What a page's head holds; a browser starts the body at the first thing that is none of these. */
const HEAD_TAGS = new Set(['title', 'meta', 'link', 'base', 'style', 'script', 'noscript', 'template'])

const ELEMENT = 1
const TEXT = 3

function belongsInHead(node: ChildNode): boolean {
  if (node.nodeType === ELEMENT) return HEAD_TAGS.has(node.nodeName.toLowerCase())
  return node.nodeType !== TEXT || !node.textContent?.trim()
}

/**
 * Parses a page as a browser does. HTML lets a page leave out its <html>, <head> and <body> tags, and many do; linkedom
 * adds none of them, and without them finds no title and no text.
 */
function parsePage(html: string): Document {
  const parsed = parseHTML(html).document
  const doc = parsed.documentElement?.localName === 'html' ? parsed : parseHTML(`<html>${html}</html>`).document
  const root = doc.documentElement
  const tagged = (name: string) => [...root.children].find((element) => element.localName === name)
  const [head, body] = [tagged('head'), tagged('body')]
  if (head && body) return doc
  const content = [...root.childNodes].flatMap((node) =>
    node === head || node === body ? [...node.childNodes] : [node],
  )
  const [newHead, newBody] = [doc.createElement('head'), doc.createElement('body')]
  let target = newHead
  for (const node of content) {
    if (!belongsInHead(node)) target = newBody
    target.appendChild(node)
  }
  root.replaceChildren(newHead, newBody)
  return doc
}

/**
 * Reads a page's HTML into an article's draft, as the browser does with its own DOM. `title` is put in place of the
 * page's. Someone else's HTML can make this run for minutes or run out of memory, so the server never calls it itself:
 * `readPage` runs it in a process of its own (`read-child.ts`).
 */
export function readHtml(
  html: string,
  finalUrl: string,
  title?: string,
  maxDraftLength = MAX_DRAFT_LENGTH,
): DraftResult {
  const article = readDocument(parsePage(html), finalUrl)
  const result = draftArticle(article && title !== undefined ? { ...article, title } : article, finalUrl)
  if (result.ok && JSON.stringify(result.draft.book).length > maxDraftLength)
    return { ok: false, problem: 'no_article' }
  return result
}
