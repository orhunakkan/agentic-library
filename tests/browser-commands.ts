import type {} from '@vitest/browser-playwright'
import type { BrowserCommand } from 'vitest/node'

/**
 * Turns Chromium's forced colours (Windows' contrast themes) on or off for the page the tests run in, through
 * Playwright, so a component test can check what the app's CSS does with them. Registered in
 * `vitest.browser.config.ts`; tests call it through `useForcedColors()` in `support/client/forced-colors.ts`.
 */
export const forcedColors: BrowserCommand<[active: boolean]> = async ({ page }, active) => {
  await page.emulateMedia({ forcedColors: active ? 'active' : 'none' })
}

/**
 * Says the system asks for more contrast, as macOS and iOS do with Increase contrast on, or stops saying so, by
 * emulating `prefers-contrast: more` through Playwright. Chromium fires the media query's `change` as it would for a
 * real setting. Registered in `vitest.browser.config.ts`; tests call it through `useMoreContrast()` in
 * `support/client/more-contrast.ts`.
 */
export const moreContrast: BrowserCommand<[active: boolean]> = async ({ page }, active) => {
  await page.emulateMedia({ contrast: active ? 'more' : 'no-preference' })
}
