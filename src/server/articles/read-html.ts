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
const HEAD_TAGS = new Set(['title', 'meta', 'link', 'base', 'style', 'script', 'noscript'])

const ELEMENT = 1
const TEXT = 3

/** Neither an element nor words: a comment, or the space between two tags. */
const isBlank = (node: ChildNode): boolean =>
  node.nodeType !== ELEMENT && (node.nodeType !== TEXT || !node.textContent?.trim())

const belongsInHead = (node: ChildNode): boolean =>
  node.nodeType === ELEMENT ? HEAD_TAGS.has(node.nodeName.toLowerCase()) : isBlank(node)

/**
 * Parses a page as a browser does. HTML lets a page leave out its <html>, <head> and <body> tags, and many do, and a
 * browser moves what follows an early </body> into the body; linkedom does neither, and Readability looks nowhere else.
 * What a <template> holds isn't part of the page a browser shows, so it goes.
 */
function parsePage(html: string): Document {
  const parsed = parseHTML(html).document
  const doc = parsed.documentElement?.localName === 'html' ? parsed : parseHTML(`<html>${html}</html>`).document
  const root = doc.documentElement
  for (const template of doc.querySelectorAll('template')) template.remove()
  const tagged = (name: string) => [...root.children].find((element) => element.localName === name)
  const [head, body] = [tagged('head'), tagged('body')]
  const whole = [...root.childNodes].every((node) => node === head || node === body || isBlank(node))
  if (head && body && whole) return doc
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
