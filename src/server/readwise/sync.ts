import '@tanstack/react-start/server-only'
import type { Db } from '../db.ts'

/** A new token gets a fresh start: no pause for a refused token, and no wait after a 429 or an outage. */
export async function readwiseTokenSaved(db: Db, userId: number): Promise<void> {
  await db`update readwise_sync set paused = null, last_error = null, next_attempt_at = null where user_id = ${userId}`
}

/**
 * Forgets how far Folio got, so saving a token again sends every highlight from the start. Readwise knows each
 * highlight by its link, so sending one again doesn't make a copy.
 */
export async function readwiseTokenDeleted(db: Db, userId: number): Promise<void> {
  await db`delete from readwise_sync where user_id = ${userId}`
}
