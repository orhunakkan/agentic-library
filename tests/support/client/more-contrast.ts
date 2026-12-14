import { onTestFinished } from 'vitest'
import { commands } from 'vitest/browser'

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** Turns the system's request for more contrast on or off for the test page; see `tests/browser-commands.ts`. */
    moreContrast: (active: boolean) => Promise<void>
  }
}

/**
 * Says the system asks for more contrast (`prefers-contrast: more`), or stops saying so, until the test finishes. A
 * test can call it again to change the setting while the page is open.
 */
export async function useMoreContrast(active = true): Promise<void> {
  await commands.moreContrast(active)
  onTestFinished(() => commands.moreContrast(false))
}
