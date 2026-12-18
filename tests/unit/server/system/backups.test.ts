import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readBackups } from '~/server/system/backups'
import { LATE_BACKUP_HOURS } from '~/shared/system/overview'
import { writeMetric } from '../../../../scripts/backup/steps'

const SUCCESS = 'folio_backup_last_success_timestamp_seconds'
const RESTORE_CHECK = 'folio_backup_last_restore_check_timestamp_seconds'
const HOUR = 60 * 60 * 1000
const NOW = new Date('2026-12-18T09:00:00Z')
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR)

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-status-'))
})
afterEach(() => {
  chmodSync(dir, 0o700)
  rmSync(dir, { recursive: true, force: true })
})

const write = (file: string, text: string) => writeFileSync(join(dir, file), text)
const seconds = (at: Date) => Math.floor(at.getTime() / 1000)

describe('readBackups', () => {
  it('is off with no folder set', async () => {
    expect(await readBackups(null, NOW)).toEqual({ state: 'off', lastSuccessAt: null, lastRestoreCheckAt: null })
  })

  it('reads the files the backup scripts write, with their own writer', async () => {
    writeMetric(join(dir, 'last-success.prom'), SUCCESS, ago(2))
    writeMetric(join(dir, 'last-restore-check.prom'), RESTORE_CHECK, ago(30))
    expect(await readBackups(dir, NOW)).toEqual({
      state: 'ok',
      lastSuccessAt: '2026-12-18T07:00:00.000Z',
      lastRestoreCheckAt: '2026-12-17T03:00:00.000Z',
    })
  })

  it(`is late after ${LATE_BACKUP_HOURS} hours with no backup`, async () => {
    write('last-success.prom', `${SUCCESS} ${seconds(ago(LATE_BACKUP_HOURS))}\n`)
    expect((await readBackups(dir, NOW)).state).toBe('ok')
    write('last-success.prom', `${SUCCESS} ${seconds(ago(LATE_BACKUP_HOURS)) - 1}\n`)
    expect(await readBackups(dir, NOW)).toEqual({
      state: 'late',
      lastSuccessAt: new Date((seconds(ago(LATE_BACKUP_HOURS)) - 1) * 1000).toISOString(),
      lastRestoreCheckAt: null,
    })
  })

  it('has none before the first backup reports, even beside a restore check', async () => {
    expect(await readBackups(dir, NOW)).toEqual({ state: 'none', lastSuccessAt: null, lastRestoreCheckAt: null })
    write('last-restore-check.prom', `${RESTORE_CHECK} ${seconds(ago(1))}\n`)
    expect(await readBackups(dir, NOW)).toEqual({
      state: 'none',
      lastSuccessAt: null,
      lastRestoreCheckAt: '2026-12-18T08:00:00.000Z',
    })
  })

  it.each([
    ['another metric', `folio_backup_other ${seconds(ago(1))}\n`],
    ['the other file’s metric', `${RESTORE_CHECK} ${seconds(ago(1))}\n`],
    ['no number', `${SUCCESS} soon\n`],
    ['a number glued to the name', `${SUCCESS}${seconds(ago(1))}\n`],
    ['a time more than 5 minutes ahead', `${SUCCESS} ${seconds(NOW) + 5 * 60 + 1}\n`],
    ['a file past 4 KB', `${'#'.repeat(4096)}\n${SUCCESS} ${seconds(ago(1))}\n`],
    ['a file past 4 KB in bytes, if not in letters', `${SUCCESS} ${seconds(ago(1))}\n# ${'é'.repeat(2030)}\n`],
  ])('takes %s as no time at all', async (_what, text) => {
    write('last-success.prom', text)
    expect(await readBackups(dir, NOW)).toMatchObject({ state: 'none', lastSuccessAt: null })
  })

  it('takes a time up to 5 minutes ahead, a clock’s drift', async () => {
    write('last-success.prom', `${SUCCESS} ${seconds(NOW) + 5 * 60}\n`)
    expect((await readBackups(dir, NOW)).state).toBe('ok')
  })

  it('says, and logs with the reason, when the folder can’t be read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await readBackups(join(dir, 'missing'), NOW)).toEqual({
      state: 'unreadable',
      lastSuccessAt: null,
      lastRestoreCheckAt: null,
    })
    expect(logged).toHaveBeenCalledTimes(1)
    expect(String(logged.mock.calls[0]?.[0])).toContain('BACKUP_STATUS_DIR')
    expect(String(logged.mock.calls[0]?.[0])).toContain('ENOENT')
  })

  it('says, and logs, when a status file is there but can’t be read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    write('last-success.prom', `${SUCCESS} ${seconds(ago(1))}\n`)
    chmodSync(join(dir, 'last-success.prom'), 0o000)
    expect(await readBackups(dir, NOW)).toEqual({ state: 'unreadable', lastSuccessAt: null, lastRestoreCheckAt: null })
    expect(String(logged.mock.calls[0]?.[0])).toContain('EACCES')
  })

  it('says the folder can’t be read when it is a file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    write('not-a-folder', 'x')
    expect((await readBackups(join(dir, 'not-a-folder'), NOW)).state).toBe('unreadable')
  })
})
