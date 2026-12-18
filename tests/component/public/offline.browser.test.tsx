import axe from 'axe-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { CHECK_WINDOW_MS, CHECKED_KEY } from '~/client/features/offline/store'
import { OFFERED_LOCALES } from '~/shared/i18n/locales'
import {
  AUDIO_CACHE,
  AUDIO_SUMMARY_HEADER,
  audioCheckKey,
  encodeAudioSummary,
  offlineAudioUrl,
} from '~/shared/offline/audio'
import { expectNoAxeViolations } from '../../support/client/axe'

/**
 * `public/offline.html` as the service worker shows it with no connection, in a frame of the same origin, so it reads
 * this page's real Cache Storage and stamps.
 */
const FRESH = '0b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'
const STALE = '11111111-2222-4333-8444-555555555555'

async function keepEntry(id: string, title: string, savedAt: number) {
  const summary = { id, account: 'ada', title, author: 'Virginia Woolf', bytes: 10, savedAt }
  await (await caches.open(AUDIO_CACHE)).put(
    offlineAudioUrl(id),
    new Response('{}', { headers: { [AUDIO_SUMMARY_HEADER]: encodeAudioSummary(summary) } }),
  )
}

async function openOfflinePage(): Promise<Document> {
  const frame = document.createElement('iframe')
  frame.title = 'Offline page'
  frame.src = '/offline.html'
  document.body.append(frame)
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))
  return frame.contentDocument as Document
}

/**
 * axe takes only nodes of its own window, so it checks the frame's document through a copy of itself loaded in the
 * frame, as it checks any frame on a page, and reports the frame's elements with the iframe in their selector.
 */
function loadAxeInto(frameDocument: Document) {
  const script = frameDocument.createElement('script')
  script.textContent = axe.source
  frameDocument.head.append(script)
}

beforeEach(async () => {
  await caches.delete(AUDIO_CACHE)
  localStorage.removeItem(CHECKED_KEY)
  for (const frame of document.querySelectorAll('iframe')) frame.remove()
})

describe('offline.html', () => {
  it('lists the downloaded audiobooks checked within 30 days, newest first, linking to their pages', async () => {
    await keepEntry(FRESH, 'The Waves', 1)
    await keepEntry(STALE, 'Orlando', 2)
    const now = Date.now()
    localStorage.setItem(
      CHECKED_KEY,
      JSON.stringify({ [audioCheckKey(FRESH)]: now, [audioCheckKey(STALE)]: now - CHECK_WINDOW_MS - 1 }),
    )
    const offline = await openOfflinePage()
    const section = () => offline.getElementById('audiobooks')
    await expect.poll(() => section()?.hidden).toBe(false)
    expect(section()?.querySelector('h2')?.textContent).toBe('Downloaded audiobooks')
    const links = [...(section()?.querySelectorAll('li a') ?? [])]
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['The Waves', `/account/books/${FRESH}`],
    ])
    expect(section()?.querySelector('li p')?.textContent).toBe('Virginia Woolf')
  })

  it('has no accessibility problems with a downloaded audiobook listed', async () => {
    await keepEntry(FRESH, 'The Waves', 1)
    localStorage.setItem(CHECKED_KEY, JSON.stringify({ [audioCheckKey(FRESH)]: Date.now() }))
    const offline = await openOfflinePage()
    await expect.poll(() => offline.getElementById('audiobooks')?.hidden).toBe(false)
    loadAxeInto(offline)
    await expectNoAxeViolations(document.body)
  })

  it('shows no audiobooks section when none is downloaded', async () => {
    const offline = await openOfflinePage()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(offline.getElementById('audiobooks')?.hidden).toBe(true)
  })
})

/**
 * The offline page in a frame of its own whose browser asks for `languages` and whose storage holds only `stored`.
 * Browser test files share one origin's storage, so the frame is loaded from the page's fetched text, after a script
 * that gives it its own `navigator.languages` and `localStorage`; the real `page-locale` is never set.
 */
async function openOfflineIn(languages: readonly string[], stored: Record<string, string> = {}): Promise<Document> {
  const html = await (await fetch('/offline.html')).text()
  const stub = `<script>
    Object.defineProperty(navigator, 'languages', { value: ${JSON.stringify(languages)} })
    Object.defineProperty(navigator, 'language', { value: ${JSON.stringify(languages[0] ?? 'en')} })
    const kept = new Map(Object.entries(${JSON.stringify(stored)}))
    Object.defineProperty(window, 'localStorage', {
      value: { getItem: (key) => (kept.has(key) ? kept.get(key) : null), setItem: () => {}, removeItem: () => {} },
    })
  </script>`
  const frame = document.createElement('iframe')
  frame.title = 'Offline page'
  frame.srcdoc = html.replace('<head>', `<head>${stub}`)
  document.body.append(frame)
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))
  return frame.contentDocument as Document
}

/** The page's own table of texts, by locale and key. */
async function offlineTexts(): Promise<Record<string, Record<string, string>>> {
  const html = await (await fetch('/offline.html')).text()
  const table = new DOMParser().parseFromString(html, 'text/html').getElementById('offline-texts')
  return JSON.parse(table?.textContent ?? '{}')
}

describe('offline.html’s language', () => {
  it('has every text in every offered language', async () => {
    const html = await (await fetch('/offline.html')).text()
    const keys = new Set(
      [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll<HTMLElement>('[data-text]')].map(
        (element) => element.dataset.text,
      ),
    )
    const texts = await offlineTexts()
    for (const locale of OFFERED_LOCALES.filter((offered) => offered !== 'en'))
      expect(Object.keys(texts[locale] ?? {}).sort(), locale).toEqual([...keys].sort())
  })

  it.each(OFFERED_LOCALES.filter((offered) => offered !== 'en'))(
    'is in %s when the browser asks for it, or Folio’s pages were last in it',
    async (locale) => {
      const texts = await offlineTexts()
      const byBrowser = await openOfflineIn([`${locale}-XX`, 'en'])
      expect(byBrowser.documentElement.lang).toBe(locale)
      expect(byBrowser.title).toBe(texts[locale]?.title)
      expect(byBrowser.querySelector('h1')?.textContent).toBe(texts[locale]?.offline)
      expect(byBrowser.querySelector('button')?.textContent).toBe(texts[locale]?.retry)
      const byPage = await openOfflineIn(['en-US'], { 'page-locale': locale })
      expect(byPage.querySelector('h1')?.textContent).toBe(texts[locale]?.offline)
    },
  )

  it('stays English for a language it has no texts for, and skips the pseudo-locale', async () => {
    const french = await openOfflineIn(['fr-FR', 'fr'])
    expect(french.documentElement.lang).toBe('en')
    expect(french.querySelector('h1')?.textContent).toBe('You’re offline')
    const pseudo = await openOfflineIn(['de-DE'], { 'page-locale': 'en-XA' })
    expect(pseudo.documentElement.lang).toBe('de')
    const english = await openOfflineIn(['de-DE'], { 'page-locale': 'en' })
    expect(english.querySelector('h1')?.textContent).toBe('You’re offline')
  })
})
