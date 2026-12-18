import '@tanstack/react-start/server-only'
import { constants } from 'node:fs'
import { access, open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { type BackupStatus, LATE_BACKUP_HOURS } from '../../shared/system/overview.ts'
import { logError } from '../redact.ts'

/** The most of a status file read: the backup scripts write one short line. */
const MOST_BYTES = 4096

/** A time further ahead than this is wrong, not a clock's drift, and counts as none. */
const AHEAD_MS = 5 * 60 * 1000

const HOUR_MS = 60 * 60 * 1000

/** The two files the backup scripts write (`scripts/backup/`), each with the one metric it holds. */
const FILES = {
  success: { file: 'last-success.prom', metric: 'folio_backup_last_success_timestamp_seconds' },
  restoreCheck: { file: 'last-restore-check.prom', metric: 'folio_backup_last_restore_check_timestamp_seconds' },
} as const

const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** The file's first bytes, up to one past the most read, or null when there is no such file. Other errors throw. */
async function head(path: string): Promise<Buffer | null> {
  const file = await open(path, 'r').catch((error: unknown) => {
    if (isMissing(error)) return null
    throw error
  })
  if (!file) return null
  try {
    const bytes = Buffer.alloc(MOST_BYTES + 1)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    return bytes.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}

/** The time the file's metric gives, or null for a missing file, another shape or a time too far ahead. */
async function reportedAt(dir: string, { file, metric }: { file: string; metric: string }, now: Date) {
  const bytes = await head(join(dir, file))
  if (bytes === null || bytes.length > MOST_BYTES) return null
  const seconds = bytes.toString('utf8').match(new RegExp(`^${metric} (\\d{1,12})\\s*$`, 'm'))?.[1]
  if (!seconds) return null
  const at = Number(seconds) * 1000
  return at > now.getTime() + AHEAD_MS ? null : new Date(at).toISOString()
}

/** Throws, saying why, unless `dir` is a folder Folio can list and open files in. */
async function checkDir(dir: string): Promise<void> {
  await access(dir, constants.R_OK | constants.X_OK)
  if (!(await stat(dir)).isDirectory()) throw new Error(`${dir} is not a folder`)
}

const UNREADABLE: BackupStatus = { state: 'unreadable', lastSuccessAt: null, lastRestoreCheckAt: null }

/**
 * The backups as the backup job reports them in `dir` (BACKUP_STATUS_DIR): the times in `last-success.prom` and
 * `last-restore-check.prom`. Folio doesn't open the backup itself, so this is only what the job wrote. Never throws: a
 * folder, or a file in it, that can't be read is logged with the reason and answered as `unreadable`.
 */
export async function readBackups(dir: string | null, now = new Date()): Promise<BackupStatus> {
  if (dir === null) return { state: 'off', lastSuccessAt: null, lastRestoreCheckAt: null }
  try {
    await checkDir(dir)
    const lastSuccessAt = await reportedAt(dir, FILES.success, now)
    const lastRestoreCheckAt = await reportedAt(dir, FILES.restoreCheck, now)
    return { state: backupState(lastSuccessAt, now), lastSuccessAt, lastRestoreCheckAt }
  } catch (error) {
    logError('backups: BACKUP_STATUS_DIR can’t be read', error)
    return UNREADABLE
  }
}

/** None before the first success, late once `LATE_BACKUP_HOURS` pass after it, and fine until then. */
function backupState(lastSuccessAt: string | null, now: Date): BackupStatus['state'] {
  if (lastSuccessAt === null) return 'none'
  return now.getTime() - Date.parse(lastSuccessAt) > LATE_BACKUP_HOURS * HOUR_MS ? 'late' : 'ok'
}
