import { defineConfig } from '@lingui/cli'
import { formatter } from '@lingui/format-po'

/**
 * Lingui's settings, read by `pnpm i18n:extract` and by the Vite plugin that compiles a catalogue when it's imported.
 * English is the source; Spanish and German are translated (TRANSLATING.md). `en-XA` is a pseudo-locale made from the
 * English messages when it's compiled: every letter accented and each message about 30% longer, padded with `~` inside
 * brackets, as in `[~Śĩĝń ĩń~]`. Text that was never marked for translation shows unaccented, and text a box cuts off
 * loses its closing bracket. Its catalogue holds
 * no translations of its own. (HTML collapses the default padding, spaces, so it would never show.)
 */
export default defineConfig({
  sourceLocale: 'en',
  locales: ['en', 'en-XA', 'es', 'de'],
  pseudoLocale: { locale: 'en-XA', prepend: '[', append: ']', extend: 0.3, extendCharacter: '~' },
  fallbackLocales: { 'en-XA': 'en' },
  catalogs: [{ path: '<rootDir>/src/locales/{locale}/messages', include: ['<rootDir>/src'] }],
  /** Without line numbers, so moving a message within a file doesn't change the catalogue. */
  format: formatter({ lineNumbers: false }),
})
