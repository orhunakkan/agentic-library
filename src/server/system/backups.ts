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

/** The file's first bytes, up to one past the most read, or null when it can't be read. */
async function head(path: string): Promise<string | null> {
  try {
    const file = await open(path, 'r')
    try {
      const bytes = Buffer.alloc(MOST_BYTES + 1)
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
      return bytes.subarray(0, bytesRead).toString('utf8')
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/** The time the file's metric gives, or null for a missing file, another shape or a time too far ahead. */
async function reportedAt(dir: string, { file, metric }: { file: string; metric: string }, now: Date) {
  const text = await head(join(dir, file))
  if (text === null || text.length > MOST_BYTES) return null
  const seconds = text.match(new RegExp(`^${metric} (\\d{1,12})\\s*$`, 'm'))?.[1]
  if (!seconds) return null
  const at = Number(seconds) * 1000
  return at > now.getTime() + AHEAD_MS ? null : new Date(at).toISOString()
}

/** Whether `dir` is a folder Folio can list and open files in. */
async function readableDir(dir: string): Promise<boolean> {
  try {
    await access(dir, constants.R_OK | constants.X_OK)
    return (await stat(dir)).isDirectory()
  } catch {
    return false
  }
}

/**
 * The backups as the backup job reports them in `dir` (BACKUP_STATUS_DIR): the times in `last-success.prom` and
 * `last-restore-check.prom`. Folio doesn't open the backup itself, so this is only what the job wrote. Never throws: a
 * folder that can't be read is logged and answered as `unreadable`.
 */
export async function readBackups(dir: string | null, now = new Date()): Promise<BackupStatus> {
  if (dir === null) return { state: 'off', lastSuccessAt: null, lastRestoreCheckAt: null }
  if (!(await readableDir(dir))) {
    logError('backups', new Error('BACKUP_STATUS_DIR is missing, not a folder or not readable'))
    return { state: 'unreadable', lastSuccessAt: null, lastRestoreCheckAt: null }
  }
  const lastSuccessAt = await reportedAt(dir, FILES.success, now)
  const lastRestoreCheckAt = await reportedAt(dir, FILES.restoreCheck, now)
  const state =
    lastSuccessAt === null
      ? 'none'
      : now.getTime() - Date.parse(lastSuccessAt) > LATE_BACKUP_HOURS * HOUR_MS
        ? 'late'
        : 'ok'
  return { state, lastSuccessAt, lastRestoreCheckAt }
}
