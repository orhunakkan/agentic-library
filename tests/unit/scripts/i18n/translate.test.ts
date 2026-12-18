import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import config from '../../../../lingui.config'
import { fill, isLegalOnly, todo } from '../../../../scripts/i18n/translate'

/** A catalogue of four messages as `pnpm i18n:extract` writes a new language's: one legal-only, the rest by file. */
const SPANISH = `msgid ""
msgstr ""
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=utf-8\\n"
"Content-Transfer-Encoding: 8bit\\n"
"X-Generator: @lingui/cli\\n"
"Language: es\\n"

#: src/routes/privacy.tsx
msgid "What Folio keeps"
msgstr ""

#: src/client/features/library/Shelf.tsx
msgid "{count, plural, one {# book} other {# books}}"
msgstr ""

#. The button that opens a book.
#: src/client/features/library/BookCard.tsx
#: src/routes/library/index.tsx
msgctxt "verb"
msgid "Read"
msgstr ""

#: src/client/features/account/Account.tsx
msgid "Sign in to Folio"
msgstr ""
`

/** The catalogues' format, as `lingui.config.ts` sets it. */
const format =
  config.format ??
  (() => {
    throw new Error('lingui.config.ts names no catalogue format')
  })()

let root = ''
const catalogue = () => join(root, 'src/locales/es/messages.po')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'folio-translate-'))
  mkdirSync(join(root, 'src/locales/es'), { recursive: true })
  writeFileSync(catalogue(), SPANISH)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('isLegalOnly', () => {
  it('is true only when every file a message is in is a legal one', () => {
    expect(isLegalOnly(['src/routes/privacy.tsx', 'src/client/features/legal/SourceLink.tsx'])).toBe(true)
    expect(isLegalOnly(['src/routes/privacy.tsx', 'src/routes/login.tsx'])).toBe(false)
    expect(isLegalOnly([])).toBe(false)
  })
})

describe('todo', () => {
  it('lists the messages a language lacks by source file, leaving out legal-only ones', async () => {
    const items = await todo(root, ['es'])
    expect(items.map((item) => [item.message, item.context, item.files])).toEqual([
      ['Sign in to Folio', undefined, ['src/client/features/account/Account.tsx']],
      ['Read', 'verb', ['src/client/features/library/BookCard.tsx', 'src/routes/library/index.tsx']],
      ['{count, plural, one {# book} other {# books}}', undefined, ['src/client/features/library/Shelf.tsx']],
    ])
    expect(items[1]?.comments).toEqual(['The button that opens a book.'])
    expect(await todo(root, ['es'], 1)).toHaveLength(1)
  })
})

describe('fill', () => {
  it('writes the translations that pass, refuses the rest, and a second todo skips what was written', async () => {
    const [signIn, read, books] = await todo(root, ['es'])
    const result = await fill(root, 'es', {
      [signIn?.id ?? '']: 'Inicia sesión en Folio',
      [read?.id ?? '']: 'Leer {title}',
      [books?.id ?? '']: '{count, plural, other {# libros}}',
      nothere: 'Hola',
    })
    expect(result.written).toEqual([signIn?.id])
    expect(result.refused).toEqual([
      { id: read?.id, problems: ['The argument {title} isn’t in the English.'] },
      { id: books?.id, problems: ['The plural {count} lacks the “one” form, which es uses.'] },
      { id: 'nothere', problems: ['No message has this id.'] },
    ])
    expect((await todo(root, ['es'])).map((item) => item.id)).toEqual([read?.id, books?.id])
    expect(readFileSync(catalogue(), 'utf8')).toContain('msgid "Sign in to Folio"\nmsgstr "Inicia sesión en Folio"')
  })

  it('refuses a legal-only message, which stays English until the owner has reviewed one', async () => {
    const legal = Object.entries(await format.parse(SPANISH, { locale: 'es', sourceLocale: 'en', filename: '' }))
    const [id] = legal.find(([, entry]) => entry.message === 'What Folio keeps') ?? []
    expect((await fill(root, 'es', { [id ?? '']: 'Lo que Folio guarda' })).refused).toEqual([
      { id, problems: ['This message is only on the legal pages, which stay in English.'] },
    ])
  })

  it('writes the file as the configured formatter would, in the order it read', async () => {
    const [signIn] = await todo(root, ['es'])
    await fill(root, 'es', { [signIn?.id ?? '']: 'Inicia sesión en Folio' })
    const written = readFileSync(catalogue(), 'utf8')
    const ctx = { locale: 'es', sourceLocale: 'en', filename: catalogue() }
    const again = await format.serialize(await format.parse(written, ctx), { ...ctx, existing: written })
    expect(written).toBe(again)
    expect(written.indexOf('What Folio keeps')).toBeLessThan(written.indexOf('Sign in to Folio'))
  })
})
