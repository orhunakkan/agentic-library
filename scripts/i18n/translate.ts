import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import config from '../../lingui.config.ts'
import { problemsWith } from './check-message.ts'

/**
 * The two commands a translator works with, on the catalogues in `src/locales/`:
 *
 * - `pnpm i18n:todo <locale>… [--limit 150]` prints, as JSON, the next messages any of the named languages lacks,
 *   ordered by source file: each message's id, English, context, comments and files.
 * - `pnpm i18n:fill <locale> <file.json>` takes `{ "<id>": "<translation>" }`, writes each translation that passes
 *   `problemsWith`, and lists the rest with why.
 *
 * Messages found only on the legal pages are left out of both: their English is the text that counts until the site's
 * owner has reviewed a translation. A catalogue is written with `lingui.config.ts`'s own format, in the order it was
 * read, so `lingui check sync` still passes.
 */

/** The files whose text is the legal pages', which stay English. */
export const LEGAL_FILES: readonly string[] = [
  'src/routes/privacy.tsx',
  'src/routes/terms.tsx',
  'src/routes/copyright.tsx',
  'src/routes/credits.tsx',
  'src/routes/delete-account.tsx',
  'src/client/features/legal/SourceLink.tsx',
  'src/client/components/Contact.tsx',
]

/** Whether every file a message is in is a legal page's. */
export const isLegalOnly = (files: readonly string[]): boolean =>
  files.length > 0 && files.every((file) => LEGAL_FILES.includes(file))

/** A message as the catalogue holds it, as far as these commands read it. */
interface Entry {
  message?: string
  translation?: string
  context?: string
  comments?: string[]
  origin?: [string, number?][]
  obsolete?: boolean
}

type Catalog = Record<string, Entry>

/** A message a language lacks, as `todo` lists it. */
export interface TodoItem {
  id: string
  message: string
  context?: string
  comments: string[]
  files: string[]
}

export interface FillResult {
  written: string[]
  refused: { id: string; problems: string[] }[]
}

/** The catalogues' format, as `lingui.config.ts` sets it. */
const format =
  config.format ??
  (() => {
    throw new Error('lingui.config.ts names no catalogue format')
  })()

const catalogPath = (root: string, locale: string) => join(root, 'src/locales', locale, 'messages.po')

const context = (root: string, locale: string) => ({
  locale,
  sourceLocale: config.sourceLocale ?? 'en',
  filename: catalogPath(root, locale),
})

async function readCatalog(root: string, locale: string): Promise<{ text: string; catalog: Catalog }> {
  const text = readFileSync(catalogPath(root, locale), 'utf8')
  return { text, catalog: (await format.parse(text, context(root, locale))) as Catalog }
}

const filesOf = (entry: Entry) => [...new Set((entry.origin ?? []).map(([file]) => file))]

/** The next `limit` messages, ordered by source file, that any of `locales` hasn't translated, legal-only ones left out. */
export async function todo(root: string, locales: readonly string[], limit = 150): Promise<TodoItem[]> {
  const lacking = new Map<string, TodoItem>()
  for (const locale of locales) {
    const { catalog } = await readCatalog(root, locale)
    for (const [id, entry] of Object.entries(catalog)) {
      const files = filesOf(entry)
      if (entry.obsolete || entry.translation || isLegalOnly(files) || lacking.has(id)) continue
      lacking.set(id, {
        id,
        message: entry.message ?? '',
        ...(entry.context ? { context: entry.context } : {}),
        comments: entry.comments ?? [],
        files,
      })
    }
  }
  return [...lacking.values()].sort((a, b) => (a.files[0] ?? '').localeCompare(b.files[0] ?? '', 'en')).slice(0, limit)
}

/** Why `translation` can't be written into `entry`, in `locale`; nothing when it can. */
function refusalOf(entry: Entry | undefined, translation: unknown, locale: string): string[] {
  if (entry === undefined || entry.obsolete) return ['No message has this id.']
  if (isLegalOnly(filesOf(entry))) return ['This message is only on the legal pages, which stay in English.']
  if (typeof translation !== 'string' || translation === '') return ['The translation is empty.']
  return problemsWith(entry.message ?? '', translation, locale)
}

/** Writes each of `translations` that passes the checks into `locale`'s catalogue, and says why it refused the rest. */
export async function fill(root: string, locale: string, translations: Record<string, unknown>): Promise<FillResult> {
  const { text, catalog } = await readCatalog(root, locale)
  const result: FillResult = { written: [], refused: [] }
  for (const [id, translation] of Object.entries(translations)) {
    const entry = catalog[id]
    const problems = refusalOf(entry, translation, locale)
    if (problems.length > 0 || entry === undefined || typeof translation !== 'string') {
      result.refused.push({ id, problems })
      continue
    }
    entry.translation = translation
    result.written.push(id)
  }
  if (result.written.length > 0) {
    const written = await format.serialize(catalog as never, { ...context(root, locale), existing: text })
    writeFileSync(catalogPath(root, locale), written)
  }
  return result
}

/** Runs `todo` or `fill` from the command line, from the repo's folder. */
async function main(args: readonly string[]): Promise<number> {
  const root = resolve(import.meta.dirname, '../..')
  const [command, ...rest] = args
  if (command === 'todo') {
    const at = rest.indexOf('--limit')
    const limit = at === -1 ? 150 : Number(rest[at + 1])
    const locales = rest.filter((_, i) => at === -1 || (i !== at && i !== at + 1))
    if (locales.length === 0 || !Number.isInteger(limit) || limit < 1) {
      console.error('Usage: pnpm i18n:todo <locale>… [--limit 150]')
      return 1
    }
    const items = await todo(root, locales, limit)
    console.log(items.length === 0 ? '' : JSON.stringify(items, null, 2))
    return 0
  }
  if (command === 'fill' && rest.length === 2) {
    const [locale = '', file = ''] = rest
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      console.error(`${file} isn’t a JSON object of { "<id>": "<translation>" }.`)
      return 1
    }
    const { written, refused } = await fill(root, locale, parsed as Record<string, unknown>)
    console.log(`Wrote ${written.length} translation${written.length === 1 ? '' : 's'} into ${locale}.`)
    for (const { id, problems } of refused) console.log(`Refused ${id}: ${problems.join(' ')}`)
    return refused.length > 0 ? 2 : 0
  }
  console.error('Usage: pnpm i18n:todo <locale>… [--limit 150], or pnpm i18n:fill <locale> <file.json>')
  return 1
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
