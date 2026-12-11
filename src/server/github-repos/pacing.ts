import '@tanstack/react-start/server-only'
import { getDb } from '../db.ts'
import { takePace } from '../pace.ts'

/**
 * Counts one repository view (a folder, a file, or a file Ask reads) for the reader, or answers when the next is
 * allowed. Counted in Postgres, so the limit holds across app processes.
 */
export const takeView = (userId: number, now?: Date): Promise<Date | null> =>
  takePace(getDb(), 'repo-view', String(userId), now)
