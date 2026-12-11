import type { I18n } from '@lingui/core'
import type { AnyRouter } from '@tanstack/react-router'
import { messages as english } from '~/locales/en/messages.po'
import { messages as pseudo } from '~/locales/en-XA/messages.po'
import { makeI18n } from '~/shared/i18n/catalogs'

/** The compiled catalogues as the root route sends them with a page, for the locales tests render in. */
export const PAGE_MESSAGES = { en: JSON.stringify(english), 'en-XA': JSON.stringify(pseudo) }
export type TestLocale = keyof typeof PAGE_MESSAGES

/** An i18n instance for `locale` with its real catalogue, as a page in the app has. */
export const testI18n = (locale: TestLocale): I18n => makeI18n(locale, PAGE_MESSAGES[locale])

/** The root route's context for a page in `locale`, as `__root.tsx` sets it. */
export const localeContext = (locale: TestLocale) => ({ locale, messages: PAGE_MESSAGES[locale] })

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

/**
 * The words in `texts` that the pseudo-locale would have accented: two or more letters, all plain A to Z. The
 * pseudo-locale accents every letter but v and x, so a word made only of plain letters was never translated. `allowed`
 * names words that stay as they are in every language, such as the site's name.
 */
export function untranslatedWords(texts: readonly string[], allowed: readonly string[] = []): string[] {
  return texts
    .flatMap((text) => (text.match(/\p{L}+/gu) ?? []).filter((word) => /^[A-Za-z]{2,}$/.test(word)))
    .filter((word) => !allowed.includes(word))
}

/** The title a router's matched routes give the page, from the deepest route that sets one. */
export function pageTitle(router: AnyRouter): string {
  const tags = router.state.matches.flatMap((match) => match.meta ?? [])
  const title = tags.findLast((tag) => tag !== undefined && 'title' in tag)
  return title && 'title' in title ? String(title.title) : ''
}
