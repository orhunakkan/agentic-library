import type { I18n } from '@lingui/core'
import type { AnyRouter } from '@tanstack/react-router'
import { loadMessages, pageI18n } from '~/shared/i18n/catalogs'

export { untranslatedWords } from '../shared/i18n-words'

/**
 * The locales tests render in. Only English and the pseudo-locale are loaded here; a test file that renders in Spanish
 * or German loads that catalogue itself with `loadMessages`, so other files don't pay for it.
 */
export type TestLocale = 'en' | 'en-XA' | 'es' | 'de'

/** Both catalogues, loaded as the client entry loads a page's before hydrating, so a test can render in either. */
await Promise.all([loadMessages('en'), loadMessages('en-XA')])

/** The i18n instance a page in `locale` has, with its real catalogue. */
export const testI18n = (locale: TestLocale): I18n => pageI18n({ locale })

/** Attributes whose text a reader meets: read out, or shown in a field or a tooltip. */
const TEXT_ATTRIBUTES = ['aria-label', 'placeholder', 'title', 'alt'] as const

/**
 * The text a reader of `root` meets: each line it shows, then each attribute a screen reader or a field gives them,
 * in document order. A hidden element's text and attributes are left out, as no reader meets them.
 */
export function visibleText(root: HTMLElement): string[] {
  // biome-ignore lint/performance/useDomNodeTextContent: the text as shown, leaving out hidden elements' text
  const lines = root.innerText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const labels = [...root.querySelectorAll<HTMLElement>('*')]
    .filter((element) => element.checkVisibility())
    .flatMap((element) => TEXT_ATTRIBUTES.map((name) => element.getAttribute(name)?.trim() ?? ''))
    .filter(Boolean)
  return [...lines, ...labels]
}

/** The title a router's matched routes give the page, from the deepest route that sets one. */
export function pageTitle(router: AnyRouter): string {
  const tags = router.state.matches.flatMap((match) => match.meta ?? [])
  const title = tags.findLast((tag) => tag !== undefined && 'title' in tag)
  return title && 'title' in title ? String(title.title) : ''
}
