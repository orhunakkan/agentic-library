import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import config from '../../lingui.config.ts'
import { isObject } from '../../src/shared/lib/json-shape.ts'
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

type Validation = { ok: true; entry: Entry; translation: string } | { ok: false; problems: string[] }

/** Checks whether `translation` can be written into `entry`, in `locale`, returning the validated pair or why not. */
function validateTranslation(entry: Entry | undefined, translation: unknown, locale: string): Validation {
  if (entry === undefined || entry.obsolete) return { ok: false, problems: ['No message has this id.'] }
  if (isLegalOnly(filesOf(entry)))
    return { ok: false, problems: ['This message is only on the legal pages, which stay in English.'] }
  if (typeof translation !== 'string' || translation === '')
    return { ok: false, problems: ['The translation is empty.'] }
  const problems = problemsWith(entry.message ?? '', translation, locale)
  return problems.length > 0 ? { ok: false, problems } : { ok: true, entry, translation }
}

/** Writes each of `translations` that passes the checks into `locale`'s catalogue, and says why it refused the rest. */
export async function fill(root: string, locale: string, translations: Record<string, unknown>): Promise<FillResult> {
  const { text, catalog } = await readCatalog(root, locale)
  const result: FillResult = { written: [], refused: [] }
  for (const [id, translation] of Object.entries(translations)) {
    const checked = validateTranslation(catalog[id], translation, locale)
    if (!checked.ok) {
      result.refused.push({ id, problems: checked.problems })
      continue
    }
    checked.entry.translation = checked.translation
    result.written.push(id)
  }
  if (result.written.length > 0) {
    const written = await format.serialize(catalog as never, { ...context(root, locale), existing: text })
    writeFileSync(catalogPath(root, locale), written)
  }
  return result
}

function parseTodoArgs(rest: readonly string[]): { locales: string[]; limit: number } | null {
  try {
    const { values, positionals } = parseArgs({
      args: [...rest],
      allowPositionals: true,
      options: { limit: { type: 'string' } },
    })
    const limit = values.limit === undefined ? 150 : Number(values.limit)
    if (positionals.length === 0 || !Number.isInteger(limit) || limit < 1) return null
    return { locales: positionals, limit }
  } catch {
    return null
  }
}

async function runTodo(root: string, rest: readonly string[]): Promise<number> {
  const parsed = parseTodoArgs(rest)
  if (!parsed) {
    console.error('Usage: pnpm i18n:todo <locale>… [--limit 150]')
    return 1
  }
  const items = await todo(root, parsed.locales, parsed.limit)
  console.log(items.length === 0 ? '' : JSON.stringify(items, null, 2))
  return 0
}

async function runFill(root: string, locale: string, file: string): Promise<number> {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isObject(parsed)) {
    console.error(`${file} isn’t a JSON object of { "<id>": "<translation>" }.`)
    return 1
  }
  const { written, refused } = await fill(root, locale, parsed)
  console.log(`Wrote ${written.length} translation${written.length === 1 ? '' : 's'} into ${locale}.`)
  for (const { id, problems } of refused) console.log(`Refused ${id}: ${problems.join(' ')}`)
  return refused.length > 0 ? 2 : 0
}

/** Runs `todo` or `fill` from the command line, from the repo's folder. */
async function main(args: readonly string[]): Promise<number> {
  const root = resolve(import.meta.dirname, '../..')
  const [command, ...rest] = args
  if (command === 'todo') return runTodo(root, rest)
  if (command === 'fill' && rest.length === 2) {
    const [locale = '', file = ''] = rest
    return runFill(root, locale, file)
  }
  console.error('Usage: pnpm i18n:todo <locale>… [--limit 150], or pnpm i18n:fill <locale> <file.json>')
  return 1
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
