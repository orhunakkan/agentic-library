import { Readability } from '@mozilla/readability'
import { codeLang } from '../run-code/langs.ts'
import type { ReadabilityResult } from './article-draft.ts'

const OPTIONS = { charThreshold: 500, keepClasses: false }

/**
 * Finds the article in a page, in a browser's document or one built on the server. The page's links are read against
 * its address, and each listing's language is kept, which Readability would drop with the class that names it. It
 * changes the document, so the document is the caller's own copy.
 */
export function readDocument(doc: Document, finalUrl: string): ReadabilityResult | null {
  const base = doc.createElement('base')
  base.setAttribute('href', finalUrl)
  doc.head.prepend(base)
  for (const pre of doc.querySelectorAll('pre')) {
    const code = pre.children.length === 1 && pre.firstElementChild?.tagName === 'CODE' ? pre.firstElementChild : null
    const lang = codeLang(code ? [pre, code] : [pre])
    if (lang) pre.setAttribute('data-code-language', lang)
  }
  const pageTitle = doc.title
  const result = new Readability(doc, OPTIONS).parse()
  if (!result) return null
  const { title, byline, content, excerpt, siteName, lang, publishedTime } = result
  return { title, byline, content, excerpt, siteName, lang, publishedTime, pageTitle }
}
