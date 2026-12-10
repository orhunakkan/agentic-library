import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BackupError,
  metricText,
  parseBackupConfig,
  pgDumpArgs,
  resticBackupArgs,
  resticEnv,
  resticForgetArgs,
  runStep,
  writeMetric,
} from '../../../../scripts/backup/steps.ts'

const GOOD = `
# Folio's backups
DATABASES=agentic_prod, agentic_dev
DIRS=/srv/folio/audiobooks,/etc/credstore
RESTIC_REPOSITORY=/var/lib/folio-backup/restic
RESTIC_PASSWORD_FILE=/etc/folio/restic-password
`

describe('parseBackupConfig', () => {
  it('reads the databases, the directories and restic’s two settings', () => {
    expect(parseBackupConfig(GOOD, '/etc/folio/backup.env')).toEqual({
      databases: ['agentic_prod', 'agentic_dev'],
      dirs: ['/srv/folio/audiobooks', '/etc/credstore'],
      repository: '/var/lib/folio-backup/restic',
      passwordFile: '/etc/folio/restic-password',
    })
  })

  it('takes a value in quotes, as a shell would write it', () => {
    const text = GOOD.replace('DATABASES=agentic_prod, agentic_dev', 'DATABASES="agentic_prod"')
    expect(parseBackupConfig(text, 'backup.env').databases).toEqual(['agentic_prod'])
  })

  it.each(['DATABASES', 'DIRS', 'RESTIC_REPOSITORY', 'RESTIC_PASSWORD_FILE'])(
    'names %s when it is missing or empty',
    (name) => {
      const without = GOOD.replace(new RegExp(`^${name}=.*$`, 'm'), '')
      expect(() => parseBackupConfig(without, 'backup.env')).toThrow(`backup.env: ${name} is missing`)
      const empty = GOOD.replace(new RegExp(`^(${name}=).*$`, 'm'), '$1')
      expect(() => parseBackupConfig(empty, 'backup.env')).toThrow(`backup.env: ${name} is missing`)
    },
  )

  it('refuses a database name that isn’t a plain Postgres name', () => {
    for (const name of ['-h evil', 'agentic prod', 'a;drop', `a${'b'.repeat(63)}`])
      expect(() => parseBackupConfig(GOOD.replace('agentic_dev', name), 'backup.env')).toThrow(
        /DATABASES: .* isn’t a database name/,
      )
  })

  it('refuses a directory that isn’t an absolute path', () => {
    expect(() => parseBackupConfig(GOOD.replace('/etc/credstore', 'credstore'), 'backup.env')).toThrow(
      'backup.env: DIRS: "credstore" isn’t an absolute path',
    )
  })

  it('refuses a relative password file', () => {
    expect(() =>
      parseBackupConfig(GOOD.replace('/etc/folio/restic-password', 'restic-password'), 'backup.env'),
    ).toThrow('backup.env: RESTIC_PASSWORD_FILE must be an absolute path')
  })

  it('refuses a line it can’t read, and a setting it doesn’t know, naming the line', () => {
    expect(() => parseBackupConfig(`${GOOD}\nexport DIRS`, 'backup.env')).toThrow('backup.env, line 8: not KEY=value')
    expect(() => parseBackupConfig(`${GOOD}\nDATABSES=x`, 'backup.env')).toThrow(
      'backup.env, line 8: DATABSES isn’t a backup setting',
    )
  })

  it('refuses a setting given twice', () => {
    expect(() => parseBackupConfig(`${GOOD}DIRS=/srv`, 'backup.env')).toThrow('backup.env, line 7: DIRS is set twice')
  })
})

describe('the commands', () => {
  const config = parseBackupConfig(GOOD, 'backup.env')

  it('dumps one database in Postgres’s custom format to the file given', () => {
    expect(pgDumpArgs('agentic_prod', '/var/lib/folio-backup/dumps/agentic_prod.dump')).toEqual([
      '--format=custom',
      '--file=/var/lib/folio-backup/dumps/agentic_prod.dump',
      '--dbname=agentic_prod',
    ])
  })

  it('backs up the dumps and the directories in one snapshot, tagged folio', () => {
    expect(resticBackupArgs(config, '/var/lib/folio-backup/dumps')).toEqual([
      'backup',
      '--tag',
      'folio',
      '--',
      '/var/lib/folio-backup/dumps',
      '/srv/folio/audiobooks',
      '/etc/credstore',
    ])
  })

  it('keeps 7 daily, 4 weekly and 6 monthly snapshots, and prunes the rest', () => {
    expect(resticForgetArgs()).toEqual([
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
    ])
  })

  it('hands restic its repository and password file through the environment', () => {
    expect(resticEnv(config, { PATH: '/usr/bin' })).toEqual({
      PATH: '/usr/bin',
      RESTIC_REPOSITORY: '/var/lib/folio-backup/restic',
      RESTIC_PASSWORD_FILE: '/etc/folio/restic-password',
    })
  })
})

describe('runStep', () => {
  it('says which command is missing when it isn’t installed', async () => {
    const error = await runStep('dump agentic_prod', 'pg_dump', ['--version'], { PATH: '/nonexistent' }).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(BackupError)
    expect((error as Error).message).toBe(
      'dump agentic_prod: pg_dump isn’t installed, or isn’t on the PATH (/nonexistent)',
    )
  })

  it('names the step and keeps the end of the command’s own message when it fails', async () => {
    const error = await runStep('back up', process.execPath, ['-e', 'console.error("no repo here"); process.exit(3)'], {
      PATH: process.env.PATH,
    }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BackupError)
    expect((error as Error).message).toMatch(/^back up failed \(exit 3\): no repo here$/)
  })

  it('answers with what the command printed', async () => {
    expect(await runStep('count', process.execPath, ['-e', 'console.log("4|2")'], { PATH: process.env.PATH })).toBe(
      '4|2\n',
    )
  })
})

describe('writeMetric', () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('writes the time in seconds, in the text format node_exporter’s textfile collector reads', () => {
    expect(metricText('folio_backup_last_success_timestamp_seconds', new Date('2026-12-10T03:30:00.900Z'))).toBe(
      'folio_backup_last_success_timestamp_seconds 1796873400\n',
    )
    dir = mkdtempSync(join(tmpdir(), 'folio-backup-'))
    const file = join(dir, 'last-success.prom')
    writeMetric(file, 'folio_backup_last_success_timestamp_seconds', new Date('2026-12-10T03:30:00Z'))
    expect(readFileSync(file, 'utf8')).toBe('folio_backup_last_success_timestamp_seconds 1796873400\n')
  })
})
