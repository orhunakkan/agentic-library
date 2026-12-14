import { onTestFinished } from 'vitest'
import { commands } from 'vitest/browser'
import { MORE_CONTRAST_QUERY } from '~/client/features/reader/prefs'

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** Turns the system's request for more contrast on or off for the test page; see `tests/browser-commands.ts`. */
    moreContrast: (active: boolean) => Promise<void>
  }
}

/**
 * Turns the system's request for more contrast (`prefers-contrast: more`) on or off for the test page, and waits for
 * the page to hear of it. The browser tells a media query's lists in the order they were made, so when the new list
 * made here hears its `change`, every list the app made earlier has already run its listeners.
 */
async function setMoreContrast(active: boolean): Promise<void> {
  const query = window.matchMedia(MORE_CONTRAST_QUERY)
  if (query.matches === active) return
  const changed = new Promise((resolve) => query.addEventListener('change', resolve, { once: true }))
  await commands.moreContrast(active)
  await changed
}

/**
 * Says the system asks for more contrast, or stops saying so, until the test finishes. A test can call it again to
 * change the setting while the page is open; each call returns once the page has heard of the change.
 */
export async function useMoreContrast(active = true): Promise<void> {
  await setMoreContrast(active)
  onTestFinished(() => setMoreContrast(false))
}
