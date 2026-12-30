export const SITE_NAME = 'Folio'
export const SITE_TAGLINE = 'A quiet place to read and listen.'

export const PRIVACY_UPDATED = '2026-12-21'

export const TERMS_UPDATED = '2026-11-26'

export const COPYRIGHT_UPDATED = '2026-11-26'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function shortDate(when: Date | string): string {
  const date = typeof when === 'string' ? new Date(when.length === 10 ? `${when}T00:00:00Z` : when) : when
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/**
 * Joins the site's origin and a root-relative path into an absolute canonical URL, returning undefined when no valid
 * origin is available (such as while prerendering the offline shell).
 */
export function canonicalUrl(origin: string | undefined, path: string): string | undefined {
  if (!origin) return undefined
  try {
    return new URL(path, origin).toString()
  } catch {
    return undefined
  }
}

/** The `<link rel="canonical">` list for a route's `head()`, empty when no origin is available. */
export function canonicalLinks(origin: string | undefined, path: string): { rel: 'canonical'; href: string }[] {
  const href = canonicalUrl(origin, path)
  return href ? [{ rel: 'canonical', href }] : []
}

/** A legal page's head: the title and description for the tab, search results and link previews, and its canonical. */
export const legalHead = (title: string, path: string, description: string, origin: string | undefined) => ({
  meta: [
    { title: `${title} | ${SITE_NAME}` },
    { name: 'description', content: description },
    { property: 'og:title', content: `${title} | ${SITE_NAME}` },
    { property: 'og:description', content: description },
  ],
  links: canonicalLinks(origin, path),
})

/** A private or account page's head: its title and noindex, plus a strict referrer policy on token-bearing pages. */
export function privateHead(title: string, options?: { strictReferrer?: boolean }) {
  return {
    meta: [
      { title: `${title} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
      ...(options?.strictReferrer ? [{ name: 'referrer', content: 'strict-origin' }] : []),
    ],
  }
}
