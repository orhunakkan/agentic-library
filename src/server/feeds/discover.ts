import '@tanstack/react-start/server-only'
import { type ArticleUrlOptions, parseArticleUrl } from '../../shared/articles/article-url.ts'
import { parseHtml } from '../../shared/import/html.ts'

/** The most feed links tried for one page. */
const MAX_LINKS = 5

const FEED_TYPES = new Set(['application/rss+xml', 'application/atom+xml', 'application/feed+json'])

const words = (value: string | undefined) => (value ?? '').toLowerCase().split(/\s+/)

/**
 * The feeds a page offers in its `<link rel="alternate">` tags, of type RSS, Atom or JSON Feed: resolved against the
 * page, checked as article addresses, without repeats, in page order, at most 5.
 */
export function feedLinks(html: string, pageUrl: string, options: ArticleUrlOptions = {}): string[] {
  const found: string[] = []
  for (const link of parseHtml(html).querySelectorAll('link')) {
    if (found.length >= MAX_LINKS) break
    if (!words(link.getAttribute('rel')).includes('alternate')) continue
    const [type = ''] = (link.getAttribute('type') ?? '').split(';')
    const href = (link.getAttribute('href') ?? '').trim()
    if (!FEED_TYPES.has(type.trim().toLowerCase()) || !href) continue
    let resolved: URL
    try {
      resolved = new URL(href, pageUrl)
    } catch {
      continue
    }
    const checked = parseArticleUrl(resolved.href, options)
    if (checked.ok && !found.includes(checked.url.href)) found.push(checked.url.href)
  }
  return found
}
