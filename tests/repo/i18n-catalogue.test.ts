import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/**
 * The message catalogues in `src/locales/` hold every message the code marks for translation, and nothing else: a
 * message added, changed or removed in the code without `pnpm i18n:extract` fails here, so a translator never works
 * from a catalogue that has drifted from the app.
 */
describe('the message catalogues', () => {
  it('are what `pnpm i18n:extract` would write', () => {
    const check = spawnSync('node_modules/.bin/lingui', ['check', 'sync', '--clean'], { encoding: 'utf8' })
    expect(check.status, `${check.stdout}${check.stderr}\nRun \`pnpm i18n:extract\` and commit the catalogues.`).toBe(0)
  }, 60_000)
})
