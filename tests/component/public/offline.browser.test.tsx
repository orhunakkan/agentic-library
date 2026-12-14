import axe from 'axe-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { CHECK_WINDOW_MS, CHECKED_KEY } from '~/client/features/offline/store'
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
