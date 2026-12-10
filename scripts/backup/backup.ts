import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  BackupError,
  parseBackupConfig,
  pgDumpArgs,
  resticBackupArgs,
  resticEnv,
  resticForgetArgs,
  runStep,
  writeMetric,
} from './steps.ts'

/**
 * Folio's nightly backup, run by folio-backup.service (see install.sh beside this file). It dumps each database in
 * DATABASES with `pg_dump --format=custom`, backs the dumps up with the directories in DIRS as one restic snapshot
 * tagged `folio`, keeps 7 daily, 4 weekly and 6 monthly snapshots, and on success writes the time to
 * `last-success.prom` for node_exporter's textfile collector. Any failure exits 1 with one line naming the step.
 *
 * The dumps are written to `dumps/` in the state directory, the same path every night, so the weekly restore check
 * finds them in any snapshot, and are deleted again once restic has them: they aren't encrypted.
 *
 *   node backup.ts [--config /etc/folio/backup.env]
 */

const USAGE = 'usage: node backup.ts [--config /etc/folio/backup.env]'
const DEFAULT_CONFIG = '/etc/folio/backup.env'
export const DEFAULT_STATE_DIR = '/var/lib/folio-backup'
export const DUMPS = 'dumps'
const METRIC = 'folio_backup_last_success_timestamp_seconds'

/** systemd's StateDirectory=, or the same path when run by hand. */
export const stateDir = () => process.env.STATE_DIRECTORY?.split(':')[0] || DEFAULT_STATE_DIR

/** Reads the settings file named by `--config`, or the default one. */
export function readConfig(argv: string[]) {
  let path: string
  try {
    path = parseArgs({ args: argv, options: { config: { type: 'string' } } }).values.config ?? DEFAULT_CONFIG
  } catch (error) {
    throw new BackupError(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
  }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new BackupError(`can’t read ${path}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`)
  }
  return parseBackupConfig(text, path)
}

async function backup(argv: string[]): Promise<void> {
  const config = readConfig(argv)
  const state = stateDir()
  const dumps = join(state, DUMPS)
  rmSync(dumps, { recursive: true, force: true })
  mkdirSync(dumps, { recursive: true, mode: 0o700 })
  try {
    for (const database of config.databases) {
      await runStep(`dump ${database}`, 'pg_dump', pgDumpArgs(database, join(dumps, `${database}.dump`)), process.env)
      console.log(`backup: dumped ${database}`)
    }
    const env = resticEnv(config, process.env)
    process.stdout.write(await runStep('restic backup', 'restic', resticBackupArgs(config, dumps), env))
    process.stdout.write(await runStep('restic forget', 'restic', resticForgetArgs(), env))
  } finally {
    rmSync(dumps, { recursive: true, force: true })
  }
  writeMetric(join(state, 'last-success.prom'), METRIC, new Date())
  console.log('backup: done')
}

if (import.meta.main) {
  try {
    await backup(process.argv.slice(2))
  } catch (error) {
    console.error(`backup: ${error instanceof BackupError ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
