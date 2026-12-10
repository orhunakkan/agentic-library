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

export interface Comparison {
  live: Counts
  restored: Counts
  problems: string[]
}

async function countRows(database: string, env: Env): Promise<Counts> {
  return parseCounts(await runStep(`count ${database}`, 'psql', psqlArgs(database, countsQuery()), env))
}

async function dropScratch(scratch: string, env: Env): Promise<void> {
  const sql = `drop database if exists "${scratch}" with (force)`
  await runStep(`drop ${scratch}`, 'psql', psqlArgs(MAINTENANCE_DATABASE, sql), env)
}

/**
 * Restores `dumpFile`, a `pg_dump --format=custom` of `database`, into the scratch database and compares its counts
 * with the live database's. The scratch database is dropped before and after, whatever happens in between.
 */
export async function restoreAndCompare(database: string, dumpFile: string, env: Env): Promise<Comparison> {
  const scratch = scratchDatabase(database)
  await dropScratch(scratch, env)
  try {
    await runStep(`create ${scratch}`, 'psql', psqlArgs(MAINTENANCE_DATABASE, `create database "${scratch}"`), env)
    await runStep(`restore ${database}`, 'pg_restore', pgRestoreArgs(scratch, dumpFile), env)
    const restored = await countRows(scratch, env)
    const live = await countRows(database, env)
    return { live, restored, problems: compareCounts(live, restored) }
  } finally {
    await dropScratch(scratch, env)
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
