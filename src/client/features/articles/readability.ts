import type { ReadabilityResult } from '~/shared/articles/article-draft'
import { readDocument } from '~/shared/articles/read-document'

/** Finds the article in a page's HTML, parsed by the browser without running it. */
export const readArticle = (html: string, finalUrl: string): ReadabilityResult | null =>
  readDocument(new DOMParser().parseFromString(html, 'text/html'), finalUrl)
