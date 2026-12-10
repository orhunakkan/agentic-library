import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DUMPS, readConfig, stateDir } from './backup.ts'
import {
  BackupError,
  type Counts,
  compareCounts,
  countsQuery,
  parseCounts,
  pgRestoreArgs,
  psqlArgs,
  resticEnv,
  resticRestoreArgs,
  runStep,
  scratchDatabase,
  writeMetric,
} from './steps.ts'

/**
 * Folio's weekly restore check, run by folio-backup-restore-check.timer. For each database in backup.env it restores
 * the newest snapshot's dump into a scratch database, `<database>_restore_check`, compares the rows in users,
 * user_books, highlights and notes with the live database, and drops the scratch database again. It passes when every
 * table the live database has rows in was restored with some, and none with more than the live one. On a pass it
 * writes the time to `last-restore-check.prom` for node_exporter; on a failure it exits 1 saying what was wrong.
 *
 *   node restore-check.ts [--config /etc/folio/backup.env]
 */

const METRIC = 'folio_backup_last_restore_check_timestamp_seconds'
/** The database psql connects to for creating and dropping the scratch one. */
const MAINTENANCE_DATABASE = 'postgres'

type Env = Record<string, string | undefined>
/** Runs one step's command; `runStep`, but a stand-in in the unit test. */
type Run = (step: string, command: string, args: readonly string[], env: Env) => Promise<string>

export interface Comparison {
  live: Counts
  restored: Counts
  problems: string[]
}

async function countRows(database: string, env: Env, run: Run): Promise<Counts> {
  return parseCounts(await run(`count ${database}`, 'psql', psqlArgs(database, countsQuery()), env))
}

async function dropScratch(scratch: string, env: Env, run: Run): Promise<void> {
  const sql = `drop database if exists "${scratch}" with (force)`
  await run(`drop ${scratch}`, 'psql', psqlArgs(MAINTENANCE_DATABASE, sql), env)
}

/**
 * Restores `dumpFile`, a `pg_dump --format=custom` of `database`, into the existing database `scratch`, over whatever
 * it holds, and compares the restored counts with the live database's.
 */
export async function compareRestore(
  database: string,
  scratch: string,
  dumpFile: string,
  env: Env,
  run: Run = runStep,
): Promise<Comparison> {
  await run(`restore ${database}`, 'pg_restore', pgRestoreArgs(scratch, dumpFile), env)
  const restored = await countRows(scratch, env, run)
  const live = await countRows(database, env, run)
  return { live, restored, problems: compareCounts(live, restored) }
}

/**
 * `compareRestore` into a fresh scratch database, `<database>_restore_check`, which is dropped before and after,
 * whatever happens in between.
 */
export async function restoreAndCompare(
  database: string,
  dumpFile: string,
  env: Env,
  run: Run = runStep,
): Promise<Comparison> {
  const scratch = scratchDatabase(database)
  await dropScratch(scratch, env, run)
  try {
    await run(`create ${scratch}`, 'psql', psqlArgs(MAINTENANCE_DATABASE, `create database "${scratch}"`), env)
    return await compareRestore(database, scratch, dumpFile, env, run)
  } finally {
    await dropScratch(scratch, env, run)
  }
}

async function restoreCheck(argv: string[]): Promise<void> {
  const config = readConfig(argv)
  const state = stateDir()
  const target = join(state, 'restore-check')
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true, mode: 0o700 })
  const problems: string[] = []
  try {
    for (const database of config.databases) {
      const dumpFile = join(state, DUMPS, `${database}.dump`)
      await runStep(
        `restic restore ${database}`,
        'restic',
        resticRestoreArgs(dumpFile, target),
        resticEnv(config, process.env),
      )
      const { live, restored, problems: found } = await restoreAndCompare(database, join(target, dumpFile), process.env)
      console.log(`restore check: ${database}: live ${JSON.stringify(live)}, restored ${JSON.stringify(restored)}`)
      problems.push(...found.map((problem) => `${database}: ${problem}`))
    }
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
  if (problems.length > 0) throw new BackupError(`the restore check failed:\n${problems.join('\n')}`)
  writeMetric(join(state, 'last-restore-check.prom'), METRIC, new Date())
  console.log('restore check: passed')
}

if (import.meta.main) {
  try {
    await restoreCheck(process.argv.slice(2))
  } catch (error) {
    console.error(`restore check: ${error instanceof BackupError ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
