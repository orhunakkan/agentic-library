import { onTestFinished } from 'vitest'
import { commands } from 'vitest/browser'

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** Turns forced colours on or off for the test page; see `tests/browser-commands.ts`. */
    forcedColors: (active: boolean) => Promise<void>
  }
}

/** Shows the page with forced colours, as with a Windows contrast theme on, until the test finishes. */
export async function useForcedColors(): Promise<void> {
  await commands.forcedColors(true)
  onTestFinished(() => commands.forcedColors(false))
}
