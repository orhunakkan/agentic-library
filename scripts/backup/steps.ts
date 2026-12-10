import { execFile } from 'node:child_process'
import { renameSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'

/**
 * The parts of the backup scripts that decide what runs: reading `/etc/folio/backup.env`, building each command's
 * arguments, running a command, and writing a time for node_exporter. Only Node's own modules, so the scripts run from
 * `/opt/folio-backup` with no `node_modules`, as the deploy poller does.
 */

export interface BackupConfig {
  /** The Postgres databases to dump, each reached by name over the local socket (peer authentication). */
  databases: string[]
  /** Absolute paths of the directories backed up beside the dumps: audiobooks, pictures, the app's credentials. */
  dirs: string[]
  repository: string
  passwordFile: string
}

/** A failure the scripts report in one line, naming the step that failed. */
export class BackupError extends Error {
  name = 'BackupError'
}

const SETTINGS = ['DATABASES', 'DIRS', 'RESTIC_REPOSITORY', 'RESTIC_PASSWORD_FILE'] as const
type Setting = (typeof SETTINGS)[number]
const isSetting = (name: string): name is Setting => (SETTINGS as readonly string[]).includes(name)

/** A plain Postgres name: no quoting needed, and nothing a command could read as an option. */
const DATABASE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/

/** Strips one pair of matching quotes, the way the shell and systemd's EnvironmentFile= read a value. */
function unquote(value: string): string {
  const match = /^(["'])(.*)\1$/.exec(value)
  return match ? (match[2] as string) : value
}

const list = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

/**
 * Reads the backup settings, `KEY=value` lines with `#` comments, as in `scripts/backup/backup.env.example`. Throws a
 * BackupError naming `source`, and the line where there is one, for anything missing, unknown or malformed.
 */
export function parseBackupConfig(text: string, source: string): BackupConfig {
  const values = new Map<Setting, string>()
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const where = `${source}, line ${index + 1}`
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line)
    if (!match) throw new BackupError(`${where}: not KEY=value`)
    const [, name = '', value = ''] = match
    if (!isSetting(name)) throw new BackupError(`${where}: ${name} isn’t a backup setting`)
    if (values.has(name)) throw new BackupError(`${where}: ${name} is set twice`)
    values.set(name, unquote(value.trim()).trim())
  })
  const required = (name: Setting) => {
    const value = values.get(name)
    if (!value) throw new BackupError(`${source}: ${name} is missing`)
    return value
  }
  const databases = list(required('DATABASES'))
  const dirs = list(required('DIRS'))
  const repository = required('RESTIC_REPOSITORY')
  const passwordFile = required('RESTIC_PASSWORD_FILE')
  for (const database of databases)
    if (!DATABASE_NAME.test(database))
      throw new BackupError(`${source}: DATABASES: "${database}" isn’t a database name (letters, digits and _)`)
  for (const dir of dirs)
    if (!isAbsolute(dir)) throw new BackupError(`${source}: DIRS: "${dir}" isn’t an absolute path`)
  if (!isAbsolute(passwordFile)) throw new BackupError(`${source}: RESTIC_PASSWORD_FILE must be an absolute path`)
  return { databases, dirs, repository, passwordFile }
}

export const pgDumpArgs = (database: string, file: string): string[] => [
  '--format=custom',
  `--file=${file}`,
  `--dbname=${database}`,
]

/** One snapshot holding the dumps and the directories. `--` keeps a path from ever being read as an option. */
export const resticBackupArgs = (config: BackupConfig, dumpsDir: string): string[] => [
  'backup',
  '--tag',
  'folio',
  '--',
  dumpsDir,
  ...config.dirs,
]

export const resticForgetArgs = (): string[] => [
  'forget',
  '--tag',
  'folio',
  '--prune',
  '--keep-daily',
  '7',
  '--keep-weekly',
  '4',
  '--keep-monthly',
  '6',
]

type Env = Record<string, string | undefined>

/** The environment restic runs with: the caller's, plus where the repository is and the file holding its password. */
export const resticEnv = (config: BackupConfig, env: Env): Env => ({
  ...env,
  RESTIC_REPOSITORY: config.repository,
  RESTIC_PASSWORD_FILE: config.passwordFile,
})

/** The most of a failed command's own message kept in the error, from its end, where the reason usually is. */
const MESSAGE_TAIL = 500

/**
 * Runs one command with `execFile`, never through a shell, and answers with what it printed. A failure becomes a
 * BackupError that names `step`, and says so plainly when the command isn't installed.
 */
export function runStep(step: string, command: string, args: readonly string[], env: Env): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { env, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout)
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return reject(new BackupError(`${step}: ${command} isn’t installed, or isn’t on the PATH (${env.PATH ?? ''})`))
      const said = (stderr || stdout || error.message).trim().slice(-MESSAGE_TAIL)
      reject(new BackupError(`${step} failed (exit ${error.code ?? error.signal}): ${said}`))
    })
  })
}

export const metricText = (name: string, at: Date): string => `${name} ${Math.floor(at.getTime() / 1000)}\n`

/** Writes the metric beside its file and renames it in place, so the collector never reads half a file. */
export function writeMetric(file: string, name: string, at: Date): void {
  const partial = `${file}.partial`
  writeFileSync(partial, metricText(name, at), { mode: 0o644 })
  renameSync(partial, file)
}
