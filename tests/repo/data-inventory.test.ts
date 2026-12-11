import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Keeps docs/data-inventory.md true to the schema: every table the migrations leave behind has a row in it, and every
 * row names a table that exists. The privacy page's promises are checked against that file, so a table missing from it
 * is a promise nobody checked.
 */

const INVENTORY = 'docs/data-inventory.md'
const MIGRATIONS = 'db/migrations'
/** Tables made by something other than a migration, each with what makes it. */
const NOT_FROM_MIGRATIONS: Record<string, string> = {
  schema_migrations: 'scripts/db/migrate.ts, which records the migrations it ran',
}
/** Where the inventory stops listing tables and starts on files, logs and backups. */
const OUTSIDE_THE_DATABASE = '\n## Outside the database'

/** The tables a run of the migrations, in order, leaves behind: each one created and not dropped later. */
function tablesLeft(migrations: readonly string[]): Set<string> {
  const tables = new Set<string>()
  for (const sql of migrations)
    for (const [, verb, name] of sql.matchAll(
      /\b(create|drop) table (?:if (?:not )?exists )?"?([a-z_][a-z0-9_]*)"?/gi,
    )) {
      if (!name) continue
      if (verb?.toLowerCase() === 'create') tables.add(name)
      else tables.delete(name)
    }
  return tables
}

/** The tables the inventory's rows name: each `name` in a table row's first cell, before the part on files and logs. */
function inventoriedTables(markdown: string): string[] {
  const database = markdown.split(OUTSIDE_THE_DATABASE)[0] ?? ''
  return database
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .flatMap((line) => [...(line.split('|')[1] ?? '').matchAll(/`([a-z_][a-z0-9_]*)`/g)].map(([, name]) => name ?? ''))
}

/** What's wrong between the schema's tables and the inventory's rows: a table without a row, or a row for nothing. */
function inventoryProblems(tables: ReadonlySet<string>, rows: readonly string[]): string[] {
  const listed = new Set(rows)
  const seen = new Set<string>()
  const problems: string[] = []
  for (const table of [...tables].sort()) if (!listed.has(table)) problems.push(`${table} has no row in ${INVENTORY}`)
  for (const row of rows) {
    if (seen.has(row)) problems.push(`${row} has two rows in ${INVENTORY}`)
    else if (!tables.has(row)) problems.push(`${INVENTORY} has a row for ${row}, which no migration leaves behind`)
    seen.add(row)
  }
  return problems
}

const migrationTexts = () =>
  readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(join(MIGRATIONS, name), 'utf8'))

describe('the data inventory', () => {
  it('has one row for each table the migrations leave behind, and none for anything else', () => {
    const tables = new Set([...tablesLeft(migrationTexts()), ...Object.keys(NOT_FROM_MIGRATIONS)])
    expect(inventoryProblems(tables, inventoriedTables(readFileSync(INVENTORY, 'utf8')))).toEqual([])
  })

  it('still lists files, logs and backups after the tables', () => {
    const markdown = readFileSync(INVENTORY, 'utf8')
    expect(markdown).toContain(OUTSIDE_THE_DATABASE)
    for (const place of ['AUDIOBOOKS_DIR', 'Backups', "Folio's log", 'error tracker'])
      expect(markdown.split(OUTSIDE_THE_DATABASE)[1]).toContain(place)
  })
})

describe('the inventory check fails on drift', () => {
  it('names a table a new migration adds without a row', () => {
    const tables = tablesLeft(['create table books (id int);', 'create table if not exists margins (id int);'])
    expect(inventoryProblems(tables, inventoriedTables('| Table |\n| --- |\n| `books` | Books |\n'))).toEqual([
      `margins has no row in ${INVENTORY}`,
    ])
  })

  it('leaves out a table a later migration drops, and names a row left for it', () => {
    const tables = tablesLeft(['create table books (id int);\ncreate table plans (id int);', 'drop table plans;'])
    expect([...tables]).toEqual(['books'])
    expect(inventoryProblems(tables, ['books', 'plans'])).toEqual([
      `${INVENTORY} has a row for plans, which no migration leaves behind`,
    ])
  })

  it('reads every name in a row’s first cell, a table only once, and nothing after the tables', () => {
    const markdown = [
      '| `books`, `pages` | Books and pages | Yes |',
      '| `books` | Books again | `not_a_table` |',
      '',
      '## Outside the database',
      '| `AUDIOBOOKS_DIR` | Files |',
    ].join('\n')
    expect(inventoriedTables(markdown)).toEqual(['books', 'pages', 'books'])
    expect(inventoryProblems(new Set(['books', 'pages']), inventoriedTables(markdown))).toEqual([
      `books has two rows in ${INVENTORY}`,
    ])
  })
})
