import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import config from '../../lingui.config'
import { problemsWith } from '../../scripts/i18n/check-message'
import { isLegalOnly } from '../../scripts/i18n/translate'
import { OFFERED_LOCALES, PSEUDO_LOCALE, SOURCE_LOCALE } from '../../src/shared/i18n/locales'

/**
 * The translations in `src/locales/` are sound, and an offered language is complete. Every translation in a catalogue
 * passes the message checks (arguments, tags, plural forms, spaces, quotation marks), whether its language is offered
 * yet or not. An offered language has every message translated but those only on the legal pages, whose English is
 * the text that counts until the site's owner has reviewed a translation, and which are left empty. So an English
 * string added without its translations fails here, and so the pre-commit hook and CI.
 */

const HOW = 'Run `pnpm i18n:extract`, then `pnpm i18n:todo <locale>` and `pnpm i18n:fill <locale> <file.json>`.'

interface Entry {
  message?: string
  translation?: string
  context?: string
  origin?: [string, number?][]
  obsolete?: boolean
}

/** The catalogues' format, as `lingui.config.ts` sets it. */
const format =
  config.format ??
  (() => {
    throw new Error('lingui.config.ts names no catalogue format')
  })()

const translated = readdirSync('src/locales', { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== SOURCE_LOCALE && entry.name !== PSEUDO_LOCALE)
  .map((entry) => entry.name)

async function entriesOf(locale: string): Promise<[string, Entry][]> {
  const filename = `src/locales/${locale}/messages.po`
  const ctx = { locale, sourceLocale: SOURCE_LOCALE, filename }
  const catalog = (await format.parse(readFileSync(filename, 'utf8'), ctx)) as Record<string, Entry>
  return Object.entries(catalog).filter(([, entry]) => !entry.obsolete)
}

const named = (id: string, entry: Entry) =>
  `${id} ${entry.context ? `(${entry.context}) ` : ''}“${(entry.message ?? '').slice(0, 80)}”`

const filesOf = (entry: Entry) => [...new Set((entry.origin ?? []).map(([file]) => file))]

describe('the translations', () => {
  it('each pass the checks on arguments, tags, plural forms, spaces and quotation marks', async () => {
    const problems: string[] = []
    for (const locale of translated)
      for (const [id, entry] of await entriesOf(locale)) {
        if (!entry.translation) continue
        for (const problem of problemsWith(entry.message ?? '', entry.translation, locale))
          problems.push(`${locale} ${named(id, entry)}: ${problem}`)
      }
    expect(problems, `Fix each with \`pnpm i18n:fill\`, which runs the same checks.`).toEqual([])
  })

  it('cover every message of an offered language but the legal pages’, which stay English', async () => {
    const missing: string[] = []
    const legal: string[] = []
    for (const locale of OFFERED_LOCALES.filter((offered) => offered !== SOURCE_LOCALE))
      for (const [id, entry] of await entriesOf(locale)) {
        const legalOnly = isLegalOnly(filesOf(entry))
        if (legalOnly && entry.translation) legal.push(`${locale} ${named(id, entry)}`)
        if (!legalOnly && !entry.translation) missing.push(`${locale} ${named(id, entry)}`)
      }
    expect(missing, `These messages have no translation. ${HOW}`).toEqual([])
    expect(legal, 'The legal pages stay English until the owner has reviewed a translation: empty these.').toEqual([])
  })
})
