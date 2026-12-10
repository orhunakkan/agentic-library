import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect } from 'vitest'
import { compareRestore } from '../../../../scripts/backup/restore-check.ts'
import { BackupError, pgDumpArgs, runStep } from '../../../../scripts/backup/steps.ts'
import { databaseUrl } from '../../../support/server/db'
import { it, raw } from '../../../support/server/db-test'
import { userWithEveryRow } from '../../../support/server/user-rows'

/**
 * The newest Postgres client on the machine first on the PATH, so pg_dump is never older than the server (Ubuntu keeps
 * each version's commands in /usr/lib/postgresql/<version>/bin).
 */
function newestClientPath(): string {
  const root = '/usr/lib/postgresql'
  const newest = existsSync(root)
    ? readdirSync(root)
        .filter((name) => /^\d+$/.test(name))
        .sort((a, b) => Number(a) - Number(b))
        .at(-1)
    : undefined
  return newest ? `${root}/${newest}/bin:${process.env.PATH}` : (process.env.PATH ?? '')
}

/** The worker's database, reached the way the scripts reach one: by name, with libpq's variables saying where. */
const url = new URL(databaseUrl)
const database = url.pathname.slice(1)
const env = {
  ...process.env,
  PATH: newestClientPath(),
  PGHOST: url.hostname,
  PGPORT: url.port || '5432',
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
}

/**
 * The worker's scratch database, kept between runs like the worker databases themselves: dropping a database makes
 * Postgres checkpoint, which under the full suite can wait minutes for the other workers' writes. So the test restores
 * over it with `compareRestore`, and the drop and create around it in `restoreAndCompare` have a unit test instead.
 */
const scratch = `${database.slice(0, -'_test'.length)}_restore_test`

beforeAll(async () => {
  if ((await raw`select 1 from pg_database where datname = ${scratch}`).length === 0)
    await raw`create database ${raw(scratch)}`
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'folio-restore-check-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function dump(): Promise<string> {
  const file = join(dir, `${database}.dump`)
  await runStep('dump', 'pg_dump', pgDumpArgs(database, file), env)
  return file
}

describe('compareRestore', () => {
  it('restores a dump into the scratch database, over what an earlier check left there, and finds the live rows', async () => {
    await userWithEveryRow(raw, 'ada')
    await compareRestore(database, scratch, await dump(), env)
    await userWithEveryRow(raw, 'grace')

    const result = await compareRestore(database, scratch, await dump(), env)

    expect(result.problems).toEqual([])
    expect(result.restored).toEqual(result.live)
    expect(result.restored.users).toBe(2)
    expect(Math.min(result.restored.user_books, result.restored.highlights, result.restored.notes)).toBeGreaterThan(0)
  })

  it('fails a dump that holds none of the rows the live database has', async () => {
    const file = await dump()
    await userWithEveryRow(raw, 'ada')

    expect((await compareRestore(database, scratch, file, env)).problems).toContain('users: none restored, 1 live')
  })

  it('fails a dump that holds more rows than the live database', async () => {
    await userWithEveryRow(raw, 'ada')
    await userWithEveryRow(raw, 'grace')
    const file = await dump()
    await raw`delete from users where username = 'grace'`

    expect((await compareRestore(database, scratch, file, env)).problems).toContain(
      'users: 2 restored, more than the 1 live',
    )
  })

  it('names the step when the dump can’t be restored', async () => {
    const file = join(dir, 'broken.dump')
    writeFileSync(file, 'not a dump')

    const error = await compareRestore(database, scratch, file, env).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(BackupError)
    expect((error as Error).message).toMatch(new RegExp(`^restore ${database} failed`))
  })
})
