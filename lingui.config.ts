import { defineConfig } from '@lingui/cli'
import { formatter } from '@lingui/format-po'

/**
 * Lingui's settings, read by `pnpm i18n:extract` and by the Vite plugin that compiles a catalogue when it's imported.
 * English is the source. `en-XA` is a pseudo-locale made from the English messages when it's compiled: every letter
 * accented and each message about 30% longer, so text that was never marked for translation, or that a box cuts off,
 * shows on sight. Its catalogue holds no translations of its own.
 */
export default defineConfig({
  sourceLocale: 'en',
  locales: ['en', 'en-XA'],
  pseudoLocale: { locale: 'en-XA', extend: 0.3 },
  fallbackLocales: { 'en-XA': 'en' },
  catalogs: [{ path: '<rootDir>/src/locales/{locale}/messages', include: ['<rootDir>/src'] }],
  /** Without line numbers, so moving a message within a file doesn't change the catalogue. */
  format: formatter({ lineNumbers: false }),
})
