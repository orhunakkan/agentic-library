import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BackupError,
  COUNTED_TABLES,
  compareCounts,
  countsQuery,
  metricText,
  parseBackupConfig,
  parseCounts,
  pgDumpArgs,
  pgRestoreArgs,
  psqlArgs,
  resticBackupArgs,
  resticEnv,
  resticForgetArgs,
  resticRestoreArgs,
  runStep,
  scratchDatabase,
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
      '--retry-lock=2h',
      '--tag',
      'folio',
      '--',
      '/var/lib/folio-backup/dumps',
      '/srv/folio/audiobooks',
      '/etc/credstore',
    ])
  })

  it('keeps 7 daily, 4 weekly and 6 monthly snapshots, grouped by tag so a change to DIRS starts no new group', () => {
    expect(resticForgetArgs()).toEqual([
      'forget',
      '--retry-lock=2h',
      '--tag',
      'folio',
      '--group-by',
      'host,tags',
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

describe('the restore check', () => {
  it('restores into a scratch database named after the live one', () => {
    expect(scratchDatabase('agentic_prod')).toBe('agentic_prod_restore_check')
  })

  it('refuses a scratch name longer than Postgres allows', () => {
    expect(() => scratchDatabase('a'.repeat(50))).toThrow(BackupError)
  })

  it('restores only the one dump from the latest folio snapshot', () => {
    expect(resticRestoreArgs('/var/lib/folio-backup/dumps/agentic_prod.dump', '/var/lib/folio-backup/check')).toEqual([
      'restore',
      '--retry-lock=2h',
      'latest',
      '--tag',
      'folio',
      '--target',
      '/var/lib/folio-backup/check',
      '--include',
      '/var/lib/folio-backup/dumps/agentic_prod.dump',
    ])
  })

  it('restores the dump over what is there, without its owners and grants, stopping at the first error', () => {
    expect(pgRestoreArgs('agentic_prod_restore_check', '/tmp/agentic_prod.dump')).toEqual([
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--dbname=agentic_prod_restore_check',
      '/tmp/agentic_prod.dump',
    ])
  })

  it('runs SQL through psql without the user’s psqlrc, stopping at the first error', () => {
    expect(psqlArgs('postgres', 'select 1')).toEqual([
      '--no-psqlrc',
      '--quiet',
      '--no-align',
      '--tuples-only',
      '--set=ON_ERROR_STOP=1',
      '--dbname=postgres',
      '--command=select 1',
    ])
  })

  it('counts the four tables in one row, read back by name', () => {
    expect(COUNTED_TABLES).toEqual(['users', 'user_books', 'highlights', 'notes'])
    expect(countsQuery()).toBe(
      'select (select count(*) from users), (select count(*) from user_books), (select count(*) from highlights), (select count(*) from notes)',
    )
    expect(parseCounts('12|40|300|7\n')).toEqual({ users: 12, user_books: 40, highlights: 300, notes: 7 })
  })

  it('refuses counts it can’t read', () => {
    expect(() => parseCounts('12|40|300\n')).toThrow('psql answered "12|40|300", not four counts')
    expect(() => parseCounts('a|b|c|d')).toThrow(BackupError)
  })

  it('passes when every restored count is above 0 where the live one is, and none is above the live one', () => {
    const live = { users: 12, user_books: 40, highlights: 300, notes: 0 }
    expect(compareCounts(live, { users: 12, user_books: 38, highlights: 290, notes: 0 })).toEqual([])
  })

  it('fails a table restored empty while the live one has rows', () => {
    const live = { users: 12, user_books: 40, highlights: 300, notes: 7 }
    expect(compareCounts(live, { users: 12, user_books: 40, highlights: 0, notes: 7 })).toEqual([
      'highlights: none restored, 300 live',
    ])
  })

  it('fails a table restored with more rows than the live one', () => {
    const live = { users: 12, user_books: 40, highlights: 300, notes: 7 }
    expect(compareCounts(live, { users: 13, user_books: 40, highlights: 300, notes: 7 })).toEqual([
      'users: 13 restored, more than the 12 live',
    ])
  })
})
