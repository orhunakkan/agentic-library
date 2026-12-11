import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** The repo folder: Lingui finds `lingui.config.ts` from where it runs. */
const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/**
 * The message catalogues in `src/locales/` hold every message the code marks for translation, and nothing else: a
 * message added, changed or removed in the code without `pnpm i18n:extract` fails here, so a translator never works
 * from a catalogue that has drifted from the app.
 */
describe('the message catalogues', () => {
  it('are what `pnpm i18n:extract` would write', () => {
    const check = spawnSync(`${ROOT}node_modules/.bin/lingui`, ['check', 'sync', '--clean'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    const output = `${check.error ?? ''}${check.stdout}${check.stderr}`
    expect(check.status, `${output}\nRun \`pnpm i18n:extract\` and commit the catalogues.`).toBe(0)
  }, 60_000)
})
